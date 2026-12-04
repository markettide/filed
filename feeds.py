"""
Announcements from the exchanges' official RSS feeds, for when the APIs refuse us.

From 3 December 2026 both JSON APIs answer every scripted request with Akamai's
"Access Denied" (HTTP 403), from GitHub and from home broadband alike. The RSS
feeds are published by the exchanges for exactly this kind of reader, and they
still answer. So when an API hands back nothing, the day is built from its feed.

The feeds were tried once before, on 3 September, as a top-up alongside the
APIs, and taken out again: they carry the whole exchange - debentures, fund
units, commercial paper, unlisted issuers - with no category, and names like
"VPIL-18%-RESET RATE-27-04-" cluttered the dashboard. Everything here exists to
stop that happening again:

  * Only listed companies get through. A BSE item must carry a scrip code that
    is on our listed-equity list (web/data/companies.json, plus the BSE SME
    list). An NSE item must be a /corporate/ filing - NSE files debt under
    /content/debt/ - from a symbol on NSE's own equity or SME list.

  * Every row gets a category, so the rules are not left guessing:
      NSE  the feed carries NSE's own category after "|SUBJECT:" - the same
           text the API calls "desc".
      BSE  borrowed from the same company's NSE filing on the same day, when
           there is one (most main-board companies file on both). Otherwise it
           is worked out from the subject line, and failing that left blank so
           the headline decides, exactly as for an API row with a vague one.

  * Company names are the canonical ones from companies.json wherever the
    company is on it, matched by scrip code or ISIN - not by spelling. That is
    the name a watchlist stores its key from, so a Telegram alert matches.

  * NSE's symbol is read from the attachment name (CUMMINSIND_0412...pdf) and
    checked against NSE's list. SME is NSE's own SME list, or BSE's.

The feeds only hold the latest few hundred items and BSE's has been seen empty
in the evening, so every item seen is remembered (see set_memory) and a day is
built from everything seen across the day, not just the latest copy.
"""

import csv
import datetime
import html
import io
import json
import os
import re
import time
import xml.etree.ElementTree as ET

import requests

HERE = os.path.dirname(os.path.abspath(__file__))

BSE_FEED = "https://www.bseindia.com/data/xml/announcements.xml"
NSE_FEED = "https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml"
NSE_EQUITY_LIST = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv"
NSE_SME_LIST = ("https://nsearchives.nseindia.com/emerge/corporates/content/"
                "SME_EQUITY_L.csv")
BSE_PDF_HIST = "https://www.bseindia.com/xml-data/corpfiling/AttachHis/"

COMPANIES_JSON = os.path.join(HERE, "web", "data", "companies.json")
NSE_LIST_CACHE = os.path.join(HERE, "nse_scrips.json")
NSE_LIST_DAYS = 3

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")


def _get(url, timeout=90):
    r = requests.get(url, timeout=timeout, headers={
        "User-Agent": UA, "Accept": "*/*", "Referer": "https://www.bseindia.com/"})
    r.raise_for_status()
    return r.content


def _clean(s):
    # NSE escapes some characters twice ("HCC wins &amp;#39;..."), so the XML
    # parser's one decode leaves "&#39;" behind. Decode what is left.
    return re.sub(r"\s+", " ", html.unescape(str(s or ""))).strip()


def _norm(name):
    import mcap
    return mcap.norm(name)


def file_key(url):
    """The last path segment of an attachment, which is unique per filing."""
    tail = (url or "").rstrip("/").rsplit("/", 1)[-1].split("?")[0]
    return re.sub(r"\.(pdf|zip|xml|xlsx?|docx?)$", "", tail, flags=re.I).lower()


def feed_items(xml_bytes):
    """[{title, link, description, when}] for every item in an RSS document."""
    if isinstance(xml_bytes, str):
        xml_bytes = xml_bytes.encode("utf-8")
    root = ET.fromstring(xml_bytes.lstrip(b"\xef\xbb\xbf").strip())
    out = []
    for it in root.iter("item"):
        out.append({k: _clean(it.findtext(t)) for k, t in (
            ("title", "title"), ("link", "link"),
            ("description", "description"), ("when", "pubDate"))})
    return out


def feed_dt(when):
    """'04-Dec-2026 15:54:29' (both exchanges' item format) as a datetime."""
    try:
        return datetime.datetime.strptime(when[:20], "%d-%b-%Y %H:%M:%S")
    except (TypeError, ValueError):
        return None


# ------------------------------------------------------------ company lists

_MASTER = None


def master():
    """Our listed-equity list, indexed by BSE code, ISIN and name key."""
    global _MASTER
    if _MASTER is None:
        try:
            with open(COMPANIES_JSON, encoding="utf-8") as f:
                rows = json.load(f)
        except Exception:
            rows = []
        _MASTER = {
            "code": {str(r["code"]): r for r in rows if r.get("code")},
            "isin": {r["isin"]: r for r in rows if r.get("isin")},
            "key": {r["key"]: r for r in rows if r.get("key")},
        }
    return _MASTER


_NSE = None


def _read_nse_csv(body, board):
    out = {}
    for row in csv.DictReader(io.StringIO(body.decode("utf-8", "replace"))):
        row = {(k or "").strip().upper().replace(" ", "_"): (v or "").strip()
               for k, v in row.items()}
        sym = row.get("SYMBOL")
        if sym:
            out[sym] = {"name": row.get("NAME_OF_COMPANY", ""),
                        "isin": row.get("ISIN_NUMBER", ""), "board": board}
    return out


def nse_list(log=print):
    """{symbol: {name, isin, board}} for every NSE equity, main board and SME.

    Kept on disk for a few days: a stale list only misses a company listed this
    week, and a missing list would drop every NSE filing.
    """
    global _NSE
    if _NSE is not None:
        return _NSE
    try:
        if time.time() - os.path.getmtime(NSE_LIST_CACHE) < NSE_LIST_DAYS * 86400:
            with open(NSE_LIST_CACHE, encoding="utf-8") as f:
                _NSE = json.load(f)
            return _NSE
    except Exception:
        pass
    try:
        found = _read_nse_csv(_get(NSE_EQUITY_LIST), "Main")
        found.update(_read_nse_csv(_get(NSE_SME_LIST), "SME"))
        if len(found) < 1000:
            raise ValueError(f"only {len(found)} symbols; list changed shape?")
        with open(NSE_LIST_CACHE, "w", encoding="utf-8") as f:
            json.dump(found, f, separators=(",", ":"), sort_keys=True)
        log(f"  NSE symbol list: {len(found)} (refreshed)")
        _NSE = found
    except Exception as e:
        log(f"  NSE symbol list: could not refresh ({type(e).__name__}: {e})")
        try:
            with open(NSE_LIST_CACHE, encoding="utf-8") as f:
                _NSE = json.load(f)
        except Exception:
            _NSE = {}
    return _NSE


def bse_sme_codes(log=print):
    import sources
    try:
        return sources.bse_sme_scrips(log=lambda *a, **k: None)
    except Exception:
        return {}


# ------------------------------------------------------------ memory

# Feeds roll over and BSE's has been seen empty, so what was read earlier in
# the day is kept. publish.py points this at MongoDB; without it, a file.
_MEMORY = {"load": None, "save": None}
MEMORY_DIR = os.path.join(HERE, ".feed_memory")


def set_memory(load, save):
    """load(key) -> JSON text or None; save(key, JSON text)."""
    _MEMORY["load"], _MEMORY["save"] = load, save


def _mem_load(key):
    try:
        if _MEMORY["load"]:
            raw = _MEMORY["load"](key)
        else:
            with open(os.path.join(MEMORY_DIR, key.replace(":", "_")),
                      encoding="utf-8") as f:
                raw = f.read()
        return json.loads(raw) if raw else []
    except Exception:
        return []


def _mem_save(key, rows):
    text = json.dumps(rows, ensure_ascii=False)
    try:
        if _MEMORY["save"]:
            _MEMORY["save"](key, text)
            return
        os.makedirs(MEMORY_DIR, exist_ok=True)
        with open(os.path.join(MEMORY_DIR, key.replace(":", "_")), "w",
                  encoding="utf-8") as f:
            f.write(text)
    except Exception:
        pass


def remember(exchange, day, rows):
    """Merge today's read into what was seen before; return the union."""
    key = f"mt:feed:{exchange.lower()}:{day.isoformat()}"
    seen = {r["id"]: r for r in _mem_load(key) if isinstance(r, dict) and r.get("id")}
    added = sum(1 for r in rows if r["id"] not in seen)
    for r in rows:
        seen[r["id"]] = r
    merged = sorted(seen.values(), key=lambda r: r.get("dt", ""), reverse=True)
    if added:
        _mem_save(key, merged)
    return merged


# ------------------------------------------------------------ categories

# For a BSE filing with no NSE twin. Ordered: the first match wins. Written in
# BSE's own "Category / Subcategory" words, because those are what the rules'
# category patterns were written against.
BSE_GUESS = [
    (r"financial results?|results? for the (quarter|half|year|period)|"
     r"(un)?audited (standalone|consolidated|financial)", "Result / Financial Results"),
    (r"outcome of (the )?board meeting|board meeting outcome|"
     r"outcome of (the )?meeting of (the )?board", "Board Meeting / Outcome of Board Meeting"),
    (r"board meeting|meeting of (the )?board", "Board Meeting / Board Meeting Intimation"),
    (r"\bagm\b|\begm\b|general meeting|postal ballot|e-?voting", "AGM/EGM"),
    (r"insider trading|regulation 7\s*\(|\bsast\b|regulation 29|regulation 31|"
     r"substantial acquisition", "Insider Trading / SAST"),
    (r"analysts?|investors? meet|con(ference)?\.? ?call|earnings call|"
     r"institutional investor", "Company Update / Analyst / Investor Meet"),
    (r"press release|media release", "Press Release"),
    (r"credit rating", "Company Update / Credit Rating"),
    (r"record date|book closure|dividend|bonus|stock split|sub-?division",
     "Corp. Action"),
    (r"allotment", "Corp. Action / Allotment of Securities"),
    (r"resignation|appointment|cessation|change in (management|director|kmp)",
     "Company Update / Change in Directorate"),
]
_BSE_GUESS = [(re.compile(p, re.I), c) for p, c in BSE_GUESS]


def guess_category(subject):
    for rx, cat in _BSE_GUESS:
        if rx.search(subject or ""):
            return cat
    return ""


def borrow_categories(bse_rows, nse_rows, window_minutes=90):
    """Give each uncategorised BSE row the category its NSE twin was filed under.

    A twin is the same company (by ISIN where both are known, otherwise by name
    key) filing within window_minutes. The closest in time wins. Returns how
    many were borrowed and how many guessed from the subject.
    """
    by_company = {}
    for n in nse_rows:
        if not n.get("category"):
            continue
        t = feed_dt_any(n.get("dt"))
        for k in filter(None, (n.get("_isin"), _norm(n.get("company")))):
            by_company.setdefault(k, []).append((t, n["category"]))

    borrowed = guessed = 0
    for b in bse_rows:
        if b.get("category"):
            continue
        t = feed_dt_any(b.get("dt"))
        best = None
        for k in filter(None, (b.get("_isin"), _norm(b.get("company")))):
            for nt, cat in by_company.get(k, []):
                if t and nt:
                    gap = abs((t - nt).total_seconds()) / 60
                    if gap <= window_minutes and (best is None or gap < best[0]):
                        best = (gap, cat)
            if best:
                break
        if best:
            b["category"] = best[1]
            borrowed += 1
        else:
            b["category"] = guess_category(b.get("headline"))
            guessed += 1 if b["category"] else 0
    return borrowed, guessed


def feed_dt_any(raw):
    try:
        return datetime.datetime.strptime(str(raw)[:19], "%Y-%m-%d %H:%M:%S")
    except (TypeError, ValueError):
        return None


# ------------------------------------------------------------ BSE

_BSE_CODE = re.compile(r"\((\d{6})\)\s*$")


def bse_rows(items, day, log=print):
    """Feed items -> the same row shape sources.fetch_bse produces."""
    m = master()
    sme = bse_sme_codes(log)
    want = day.isoformat()
    out, seen = [], set()
    dropped = {"other day": 0, "not a listed company": 0, "repeat": 0}
    for it in items:
        when = feed_dt(it["when"])
        if not when or when.date().isoformat() != want:
            dropped["other day"] += 1
            continue
        code_m = _BSE_CODE.search(it["title"])
        code = code_m.group(1) if code_m else ""
        known = m["code"].get(code)
        if not known and code not in sme:
            dropped["not a listed company"] += 1
            continue
        key = file_key(it["link"])
        # BSE lists one filing once per instrument the company has listed - an
        # EGM notice from a company with eight debentures is eight items.
        if not key or key in seen:
            dropped["repeat"] += 1
            continue
        seen.add(key)
        name = (known or {}).get("name") or _clean(_BSE_CODE.sub("", it["title"])).rstrip("-$ ")
        subject = it["description"]
        out.append({
            "id": "BSE-" + key,
            "exchange": "BSE",
            "company": name,
            "ticker": code,
            "category": "",
            "headline": subject,
            "dt": when.strftime("%Y-%m-%d %H:%M:%S"),
            "pdf_url": it["link"],
            "pdf_alt": BSE_PDF_HIST + it["link"].rsplit("/", 1)[-1] if it["link"] else "",
            "page_url": "",
            "critical": False,
            "source": "rss",
            "_isin": (known or {}).get("isin", ""),
        })
    log(f"  BSE feed: {len(out)} filings for {want} "
        f"(left out: {', '.join(f'{v} {k}' for k, v in dropped.items() if v) or 'none'})")
    return out


def fetch_bse_feed(day, log=print):
    try:
        items = feed_items(_get(BSE_FEED))
    except Exception as e:
        log(f"  BSE feed: could not read ({type(e).__name__}: {e})")
        items = []
    return remember("BSE", day, bse_rows(items, day, log))


# ------------------------------------------------------------ NSE

_NSE_SYMBOL = re.compile(r"^([A-Z0-9&\-]+?)_\d{8,14}")
# REITs and InvITs are listed units with their own NSE list, which the API was
# asked for ("invitsreits") but which is not in NSE's equity CSVs.
_TRUST = re.compile(r"\bREIT\b|\bInvIT\b|Infrastructure Trust|Infra Trust", re.I)
_INFORMED = re.compile(r"^.{0,160}?has informed the Exchange (about|regarding|that)\s+", re.I)


def split_nse_description(desc):
    """('headline', 'category') out of NSE's '<text> |SUBJECT: <category>'."""
    text, _, subject = (desc or "").partition("|SUBJECT:")
    text, subject = _clean(text), _clean(subject)
    head = _clean(_INFORMED.sub("", text)) or subject
    return head[:1].upper() + head[1:], subject


def nse_rows(items, day, log=print):
    """Feed items -> the same row shape sources.fetch_nse produces."""
    m = master()
    lst = nse_list(log)
    by_name = {_norm(v["name"]): s for s, v in lst.items()}
    want = day.isoformat()
    out, seen = [], set()
    dropped = {"other day": 0, "debt": 0, "XBRL copy": 0,
               "not a listed company": 0, "repeat": 0}
    for it in items:
        when = feed_dt(it["when"])
        if not when or when.date().isoformat() != want:
            dropped["other day"] += 1
            continue
        link = it["link"]
        if "/corporate/" not in link:
            dropped["debt"] += 1
            continue
        if "/xbrl/" in link or link.lower().endswith(".xml"):
            # The machine-readable copy of a filing whose PDF is its own item.
            # There is nothing in it for a person or a PDF reader.
            dropped["XBRL copy"] += 1
            continue
        fname = link.rsplit("/", 1)[-1]
        sym_m = _NSE_SYMBOL.match(fname)
        sym = sym_m.group(1) if sym_m and sym_m.group(1) in lst else ""
        if not sym:
            sym = by_name.get(_norm(it["title"]), "")
        trust = not sym and bool(_TRUST.search(it["title"]))
        if trust and sym_m:
            sym = sym_m.group(1)
        if lst and not sym:
            dropped["not a listed company"] += 1
            continue
        key = file_key(link)
        if not key or key in seen:
            dropped["repeat"] += 1
            continue
        seen.add(key)
        info = lst.get(sym, {})
        known = m["isin"].get(info.get("isin", ""))
        head, category = split_nse_description(it["description"])
        out.append({
            "id": "NSE-" + key,
            "exchange": "NSE",
            "board": "SME" if info.get("board") == "SME" or
                     (known or {}).get("board") == "SME" else "Main",
            "company": (known or {}).get("name") or info.get("name") or it["title"],
            "ticker": sym,
            "category": category,
            "headline": head,
            "dt": when.strftime("%Y-%m-%d %H:%M:%S"),
            "pdf_url": link,
            "pdf_alt": "",
            "page_url": f"https://www.nseindia.com/get-quotes/equity?symbol={sym}" if sym else "",
            "critical": False,
            "industry": "",
            "source": "rss",
            "_isin": info.get("isin", ""),
        })
    log(f"  NSE feed: {len(out)} filings for {want} "
        f"(left out: {', '.join(f'{v} {k}' for k, v in dropped.items() if v) or 'none'})")
    return out


def fetch_nse_feed(day, log=print):
    try:
        items = feed_items(_get(NSE_FEED))
    except Exception as e:
        log(f"  NSE feed: could not read ({type(e).__name__}: {e})")
        items = []
    return remember("NSE", day, nse_rows(items, day, log))


def strip_private(rows):
    for r in rows:
        r.pop("_isin", None)
    return rows

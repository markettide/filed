"""
Checks for the RSS fallback (feeds.py).

The NSE items are copied from NSE's live feed on 4 December 2026; the BSE item
shape is BSE's live feed from the same day.

Run:  python tests/test_feeds.py
"""

import datetime
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import feeds                                               # noqa: E402

CHECKS = [0]
FAILURES = []


def check(ok, what, detail=""):
    CHECKS[0] += 1
    if not ok:
        FAILURES.append(f"{what} {detail}")


DAY = datetime.date(2026, 12, 4)

NSE_XML = """<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>Cummins India Limited</title><link>https://nsearchives.nseindia.com/corporate/CUMMINSIND_04122026155407_CILSETaxorderAY1920andAY1718Dec2026.pdf</link><description>Cummins India Limited has informed the Exchange about Action(s) taken or orders passed |SUBJECT: Action(s) taken or orders passed</description><pubDate>04-Dec-2026 15:54:29</pubDate></item>
<item><title>Persistent Systems Limited</title><link>https://nsearchives.nseindia.com/corporate/xbrl/SAIIM_3142_WebXMLFile_20261204_155336747.xml</link><description>Persistent Systems Limited has informed the Exchange about Schedule of Analysts or Institutional Investors Meet |SUBJECT: Analyst/Investor Meet Para A-XBRL</description><pubDate>04-Dec-2026 15:53:38</pubDate></item>
<item><title>Ventura Securities Limited</title><link>https://nsearchives.nseindia.com/content/debt/WDM/VSL_04122026155150_Reg_57_Interrest_payment.pdf</link><description>Confirmation of Redemption/Payment of Interest and Principal |SUBJECT: Confirmation of Redemption/Payment of Interest and Principal</description><pubDate>04-Dec-2026 15:52:44</pubDate></item>
<item><title>Airpro Technology India Limited</title><link>https://nsearchives.nseindia.com/corporate/AIRPRO_04122026120000_Listing.pdf</link><description>Airpro Technology India Limited has informed the Exchange regarding Press Release |SUBJECT: Press Release</description><pubDate>04-Dec-2026 12:00:00</pubDate></item>
<item><title>Embassy Office Parks REIT</title><link>https://nsearchives.nseindia.com/corporate/EMBASSY_04122026140422_Embassy_REIT.pdf</link><description>Embassy Office Parks REIT has informed the Exchange about HCC wins &amp;#39;big&amp;#39; |SUBJECT: Updates</description><pubDate>04-Dec-2026 14:04:22</pubDate></item>
<item><title>Cummins India Limited</title><link>https://nsearchives.nseindia.com/corporate/CUMMINSIND_03122026101010_old.pdf</link><description>Old |SUBJECT: Updates</description><pubDate>03-Dec-2026 10:10:10</pubDate></item>
<item><title>Unknown Private Issuer Limited</title><link>https://nsearchives.nseindia.com/corporate/ZZZNOPE_04122026110000_x.pdf</link><description>x |SUBJECT: Updates</description><pubDate>04-Dec-2026 11:00:00</pubDate></item>
</channel></rss>"""

BSE_XML = """﻿<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel>
<item><title>Cummins India Ltd (500480)</title><link>https://www.bseindia.com/xml-data/corpfiling/AttachLive/aaaa-1111.pdf</link><description>Tax order for AY 2019-20</description><pubDate>04-Dec-2026 15:56:00</pubDate></item>
<item><title>Cummins India Ltd (500480)</title><link>https://www.bseindia.com/xml-data/corpfiling/AttachLive/aaaa-1111.pdf</link><description>Tax order for AY 2019-20</description><pubDate>04-Dec-2026 15:56:00</pubDate></item>
<item><title>Wipro Ltd (507685)</title><link>https://www.bseindia.com/xml-data/corpfiling/AttachLive/bbbb-2222.pdf</link><description>Unaudited Financial Results for the quarter ended September 30, 2026</description><pubDate>04-Dec-2026 09:00:00</pubDate></item>
<item><title>VPIL-18%-RESET RATE-27-04- (973456)</title><link>https://www.bseindia.com/xml-data/corpfiling/AttachLive/cccc-3333.pdf</link><description>Interest payment</description><pubDate>04-Dec-2026 10:00:00</pubDate></item>
</channel></rss>"""


def setup():
    feeds._MASTER = {
        "code": {"500480": {"code": "500480", "isin": "INE298A01020", "board": "Main",
                            "name": "Cummins India Ltd", "key": "cumminsindia"},
                 "507685": {"code": "507685", "isin": "INE075A01022", "board": "Main",
                            "name": "Wipro Ltd", "key": "wipro"}},
    }
    feeds._MASTER["isin"] = {r["isin"]: r for r in feeds._MASTER["code"].values()}
    feeds._MASTER["key"] = {r["key"]: r for r in feeds._MASTER["code"].values()}
    feeds._NSE = {
        "CUMMINSIND": {"name": "Cummins India Limited", "isin": "INE298A01020", "board": "Main"},
        "PERSISTENT": {"name": "Persistent Systems Limited", "isin": "INE262H01021", "board": "Main"},
        "AIRPRO": {"name": "Airpro Technology India Limited", "isin": "INE2DGI01010", "board": "SME"},
    }
    tmp = tempfile.mkdtemp()
    store = {}
    feeds.set_memory(lambda k: store.get(k), lambda k, v: store.__setitem__(k, v))
    return tmp, store


def test_nse():
    rows = feeds.nse_rows(feeds.feed_items(NSE_XML), DAY, log=lambda *a: None)
    by = {r["ticker"]: r for r in rows}
    check(set(by) == {"CUMMINSIND", "AIRPRO", "EMBASSY"}, "NSE keeps only listed equity filings of the day", sorted(by))
    c = by.get("CUMMINSIND", {})
    check(c.get("category") == "Action(s) taken or orders passed", "NSE category from SUBJECT", c.get("category"))
    check(c.get("headline") == "Action(s) taken or orders passed", "NSE headline drops boilerplate", c.get("headline"))
    check(c.get("company") == "Cummins India Ltd", "NSE name is the canonical watchlist name", c.get("company"))
    check(c.get("board") == "Main" and by.get("AIRPRO", {}).get("board") == "SME", "NSE SME board from NSE list")
    check(by.get("EMBASSY", {}).get("headline") == "HCC wins 'big'", "double-escaped text decoded", by.get("EMBASSY", {}).get("headline"))
    check(c.get("dt") == "2026-12-04 15:54:29", "NSE time", c.get("dt"))


def test_bse_and_borrow():
    nse = feeds.nse_rows(feeds.feed_items(NSE_XML), DAY, log=lambda *a: None)
    bse = feeds.bse_rows(feeds.feed_items(BSE_XML), DAY, log=lambda *a: None)
    check(len(bse) == 2, "BSE drops repeats and unlisted debt names", len(bse))
    by = {r["ticker"]: r for r in bse}
    check("973456" not in by, "BSE debt instrument left out")
    borrowed, guessed = feeds.borrow_categories(bse, nse)
    check(by["500480"]["category"] == "Action(s) taken or orders passed",
          "BSE borrows the NSE twin's category", by["500480"]["category"])
    check(by["507685"]["category"] == "Result / Financial Results",
          "BSE guesses category from subject", by["507685"]["category"])
    check((borrowed, guessed) == (1, 1), "borrow/guess counts", (borrowed, guessed))
    check(by["507685"]["pdf_alt"].endswith("/AttachHis/bbbb-2222.pdf"), "BSE history PDF link")
    feeds.strip_private(bse)
    check(all("_isin" not in r for r in bse), "private fields removed")


def test_memory_keeps_rolled_off_items(store):
    first = feeds.remember("BSE", DAY, [{"id": "BSE-a", "dt": "2026-12-04 09:00:00"}])
    later = feeds.remember("BSE", DAY, [{"id": "BSE-b", "dt": "2026-12-04 15:00:00"}])
    empty = feeds.remember("BSE", DAY, [])
    check(len(first) == 1 and [r["id"] for r in later] == ["BSE-b", "BSE-a"],
          "memory accumulates", [r["id"] for r in later])
    check(len(empty) == 2, "an empty feed does not shrink the day", len(empty))


def test_guess():
    for text, want in [
        ("Outcome of Board Meeting held on 04.12.2026", "Board Meeting / Outcome of Board Meeting"),
        ("Intimation of Board Meeting", "Board Meeting / Board Meeting Intimation"),
        ("Disclosure under Regulation 29(2) of SAST", "Insider Trading / SAST"),
        ("Please refer attached file", ""),
    ]:
        check(feeds.guess_category(text) == want, "guess", f"{text!r} -> {feeds.guess_category(text)!r}")


if __name__ == "__main__":
    _, store = setup()
    test_nse()
    test_bse_and_borrow()
    test_memory_keeps_rolled_off_items(store)
    test_guess()
    for f in FAILURES:
        print("FAIL:", f)
    print(f"{CHECKS[0] - len(FAILURES)}/{CHECKS[0]} checks passed")
    sys.exit(1 if FAILURES else 0)

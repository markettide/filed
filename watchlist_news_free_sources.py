"""Zero-cost, permission-aware watchlist news sources.

This module deliberately fetches only an explicitly configured RSS/Atom feed.
It never follows article links or copies full publisher pages.  A feed cannot be
enabled until its commercial-use permission and terms URL have been recorded.
"""

from __future__ import annotations

import datetime as dt
import html
import os
import re
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse

import requests

from watchlist_news import (
    article_id,
    canonical_url,
    clean_text,
    cluster_articles,
    parse_time,
    relevance,
)


MAX_FEED_BYTES = 2_000_000
DEFAULT_USER_AGENT = "MarketTideNewsBot/1.0 (+https://markettide.in/contact)"


@dataclass(frozen=True)
class FeedPolicy:
    """Auditable permission record for one free news feed."""

    source_id: str
    source_name: str
    feed_url: str
    terms_url: str
    allowed_domains: tuple[str, ...]
    commercial_use_allowed: bool = False
    attribution_required: bool = True
    enabled: bool = False

    def validate(self):
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{1,63}", self.source_id):
            raise ValueError("source_id must be a short lowercase identifier")
        for label, value in (("feed_url", self.feed_url), ("terms_url", self.terms_url)):
            parsed = urlparse(value)
            if parsed.scheme != "https" or not parsed.netloc:
                raise ValueError(f"{label} must be an https URL")
        if not self.allowed_domains:
            raise ValueError("allowed_domains cannot be empty")
        if self.enabled and not self.commercial_use_allowed:
            raise ValueError(
                "A feed cannot be enabled until commercial-use permission is confirmed"
            )


def _local_name(tag):
    return str(tag).rsplit("}", 1)[-1].lower()


def _child_text(element, names):
    wanted = set(names)
    for child in list(element):
        if _local_name(child.tag) in wanted and child.text:
            return clean_text(child.text)
    return ""


def _entry_link(element):
    for child in list(element):
        if _local_name(child.tag) != "link":
            continue
        href = clean_text(child.attrib.get("href"))
        rel = clean_text(child.attrib.get("rel") or "alternate").lower()
        if href and rel in {"alternate", ""}:
            return href
        if child.text:
            return clean_text(child.text)
    return ""


def _plain_snippet(value, maximum=600):
    # RSS descriptions commonly contain small HTML fragments.  Keep text only;
    # scripts, images and publisher markup are never stored.
    text = html.unescape(str(value or ""))
    text = re.sub(r"<(script|style)\b[^>]*>.*?</\1>", " ", text, flags=re.I | re.S)
    text = re.sub(r"<[^>]+>", " ", text)
    text = clean_text(text)
    return text[:maximum]


def _published_at(value):
    parsed = parse_time(value)
    if parsed:
        return parsed
    try:
        parsed = parsedate_to_datetime(str(value or ""))
    except (TypeError, ValueError, OverflowError):
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=dt.timezone.utc)
    return parsed.astimezone(dt.timezone.utc)


def parse_feed(payload, policy, companies, start, end):
    """Parse RSS 2.x or Atom XML into the existing provider-neutral shape."""
    policy.validate()
    if not policy.enabled:
        return []
    if len(payload) > MAX_FEED_BYTES:
        raise ValueError("Feed exceeds the configured two-megabyte safety limit")
    try:
        root = ET.fromstring(payload)
    except ET.ParseError as exc:
        raise ValueError("Feed returned invalid XML") from exc

    output = []
    for entry in root.iter():
        if _local_name(entry.tag) not in {"item", "entry"}:
            continue
        title = _plain_snippet(_child_text(entry, {"title"}), maximum=300)
        description = _plain_snippet(
            _child_text(entry, {"description", "summary", "content"})
        )
        link = canonical_url(_entry_link(entry))
        published = _published_at(
            _child_text(entry, {"pubdate", "published", "updated", "date"})
        )
        if not title or not link or not published or published < start or published > end:
            continue
        domain = (urlparse(link).hostname or "").lower()
        if not any(domain == allowed or domain.endswith(f".{allowed}")
                   for allowed in policy.allowed_domains):
            continue
        article = {
            "id": article_id(link),
            "title": title,
            "description": description,
            "url": link,
            "imageUrl": "",
            "sourceName": policy.source_name,
            "sourceUrl": canonical_url(policy.feed_url),
            "publishedAt": published,
            "provider": f"rss:{policy.source_id}",
            "termsUrl": policy.terms_url,
            "attributionRequired": policy.attribution_required,
        }
        article["companyKeys"] = relevance(article, companies)
        if article["companyKeys"]:
            output.append(article)
    return output


class PermittedFeedSource:
    """Conditional HTTP client for a single approved feed."""

    def __init__(self, policy, session=None, user_agent=DEFAULT_USER_AGENT):
        policy.validate()
        self.policy = policy
        self.session = session or requests.Session()
        self.user_agent = user_agent

    def fetch(self, companies, start, end, cache=None):
        if not self.policy.enabled:
            return {"articles": [], "disabled": True, "cache": cache or {}}
        cache = dict(cache or {})
        headers = {
            "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml",
            "User-Agent": self.user_agent,
        }
        if cache.get("etag"):
            headers["If-None-Match"] = cache["etag"]
        if cache.get("lastModified"):
            headers["If-Modified-Since"] = cache["lastModified"]
        response = self.session.get(
            self.policy.feed_url,
            headers=headers,
            timeout=(5, 20),
        )
        if response.status_code == 304:
            return {"articles": [], "notModified": True, "cache": cache}
        response.raise_for_status()
        payload = response.content
        if len(payload) > MAX_FEED_BYTES:
            raise ValueError("Feed exceeds the configured two-megabyte safety limit")
        next_cache = {
            "etag": response.headers.get("ETag") or cache.get("etag") or "",
            "lastModified": (
                response.headers.get("Last-Modified") or cache.get("lastModified") or ""
            ),
        }
        return {
            "articles": parse_feed(payload, self.policy, companies, start, end),
            "notModified": False,
            "cache": next_cache,
        }


def discover_from_free_feeds(sources, companies, start, end, caches=None,
                             relevance_filter=None):
    """Fetch approved feeds once, then reuse Phase 1 duplicate clustering."""
    caches = dict(caches or {})
    articles = []
    next_caches = {}
    errors = []
    for source in sources:
        source_id = getattr(source, "source_id", None)
        if not source_id:
            source_id = source.policy.source_id
        try:
            result = source.fetch(
                companies,
                start,
                end,
                cache=caches.get(source_id),
            )
            articles.extend(result.get("articles", []))
            next_caches[source_id] = result.get("cache", {})
            for error in result.get("errors") or []:
                errors.append({"sourceId": source_id, **error})
        except (requests.RequestException, ValueError) as exc:
            errors.append({"sourceId": source_id, "error": str(exc)})
    relevance_summary = {"skipped": True}
    if relevance_filter is not None:
        articles, relevance_summary = relevance_filter.apply(articles, companies)
    clustered = cluster_articles(articles)
    clustered["relevance"] = relevance_summary
    clustered["sourceCaches"] = next_caches
    clustered["sourceErrors"] = errors
    clustered["articleCount"] = len(articles)
    return clustered


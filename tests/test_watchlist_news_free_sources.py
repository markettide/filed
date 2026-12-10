import datetime as dt
import unittest

from watchlist_news_free_sources import (
    FeedPolicy,
    PermittedFeedSource,
    parse_feed,
)


UTC = dt.timezone.utc
START = dt.datetime(2026, 9, 25, tzinfo=UTC)
END = dt.datetime(2026, 10, 2, tzinfo=UTC)
RSS = b"""<?xml version="1.0"?>
<rss version="2.0"><channel><title>Example newsroom</title>
  <item>
    <title>Fortis Healthcare opens a new hospital</title>
    <description><![CDATA[<p>Fortis added hospital capacity in India.</p>]]></description>
    <link>https://news.example.com/fortis-hospital?utm_source=rss</link>
    <pubDate>Wed, 30 Sep 2026 08:00:00 +0000</pubDate>
  </item>
  <item>
    <title>Unrelated sports result</title>
    <link>https://news.example.com/sport</link>
    <pubDate>Wed, 30 Sep 2026 09:00:00 +0000</pubDate>
  </item>
</channel></rss>"""


def policy(**overrides):
    values = {
        "source_id": "example",
        "source_name": "Example Newsroom",
        "feed_url": "https://news.example.com/feed.xml",
        "terms_url": "https://news.example.com/terms",
        "allowed_domains": ("news.example.com",),
        "commercial_use_allowed": True,
        "enabled": True,
    }
    values.update(overrides)
    return FeedPolicy(**values)


class FakeResponse:
    def __init__(self, status=200, content=RSS, headers=None, json_body=None):
        self.status_code = status
        self.content = content
        self.headers = headers or {}
        self.json_body = json_body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")

    def json(self):
        return self.json_body


class FakeSession:
    def __init__(self, response):
        self.response = response
        self.calls = []

    def get(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return self.response


class SequenceSession:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def get(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return self.responses.pop(0)


class FreeNewsSourceTest(unittest.TestCase):
    def test_enabled_feed_requires_commercial_permission(self):
        with self.assertRaises(ValueError):
            policy(commercial_use_allowed=False).validate()

    def test_rss_is_normalized_and_filtered_by_company(self):
        rows = parse_feed(
            RSS,
            policy(),
            [{"name": "Fortis Healthcare Limited", "ticker": "FORTIS"}],
            START,
            END,
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["companyKeys"], ["fortishealthcare"])
        self.assertEqual(rows[0]["url"], "https://news.example.com/fortis-hospital")
        self.assertNotIn("<p>", rows[0]["description"])

    def test_article_domain_must_match_policy(self):
        changed = RSS.replace(b"news.example.com/fortis-hospital", b"blocked.example/fortis")
        rows = parse_feed(
            changed,
            policy(),
            [{"name": "Fortis Healthcare"}],
            START,
            END,
        )
        self.assertEqual(rows, [])

    def test_etag_and_last_modified_are_reused(self):
        session = FakeSession(FakeResponse(headers={"ETag": '"v2"'}))
        source = PermittedFeedSource(policy(), session=session)
        result = source.fetch(
            [{"name": "Fortis Healthcare"}],
            START,
            END,
            cache={"etag": '"v1"', "lastModified": "yesterday"},
        )
        headers = session.calls[0][1]["headers"]
        self.assertEqual(headers["If-None-Match"], '"v1"')
        self.assertEqual(headers["If-Modified-Since"], "yesterday")
        self.assertEqual(result["cache"]["etag"], '"v2"')

    def test_304_does_not_reparse_feed(self):
        source = PermittedFeedSource(
            policy(), session=FakeSession(FakeResponse(status=304, content=b""))
        )
        result = source.fetch([], START, END, cache={"etag": '"v1"'})
        self.assertTrue(result["notModified"])
        self.assertEqual(result["articles"], [])


if __name__ == "__main__":
    unittest.main()

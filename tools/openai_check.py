"""Check that the configured OpenAI key and model work for watchlist news.

Sends three made-up headlines to the relevance filter and nothing else: no news
provider, no database. Exits 1 if any headline could not be checked.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from watchlist_news import company_key  # noqa: E402
from watchlist_news_relevance import RelevanceFilter  # noqa: E402

COMPANY = "Example Motors Limited"
HEADLINES = [
    "Example Motors shares rise 5% after quarterly profit jumps",
    "Example Motors wins large government vehicle supply order",
    "Daily horoscope: what the stars say for drivers of Example Motors cars",
]


def main():
    key = company_key(COMPANY)
    articles = [{"id": str(i), "title": title, "companyKeys": [key]}
                for i, title in enumerate(HEADLINES)]
    kept, summary = RelevanceFilter().apply(articles, [{"name": COMPANY}])
    kept_ids = {row["id"] for row in kept}
    ok = not summary["errors"] and summary["checked"] == len(articles)
    if ok:
        for article in articles:
            print("KEPT   " if article["id"] in kept_ids else "removed", article["title"])
    print(json.dumps(summary))
    print("OpenAI check passed" if ok else "OpenAI check FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())

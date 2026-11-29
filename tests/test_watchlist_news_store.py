import datetime as dt
import unittest
from unittest.mock import patch

import watchlist_news_store as store


class Stories:
    """The few MongoDB operations save_discovery uses, kept in memory."""

    def __init__(self):
        self.docs = {}

    @staticmethod
    def _naive(doc):
        # Like pymongo's default: datetimes come back without a timezone.
        return {key: value.replace(tzinfo=None) if isinstance(value, dt.datetime) else value
                for key, value in doc.items()}

    def find(self, query):
        wanted = set(query["articleIds"]["$in"])
        return [self._naive(doc) for doc in self.docs.values()
                if wanted & set(doc["articleIds"])]

    def update_one(self, query, update, upsert=False):
        key = query["_id"]
        base = self.docs.get(key) or {"_id": key, **update["$setOnInsert"]}
        self.docs[key] = {**base, **update["$set"]}

    def replace_one(self, query, doc, upsert=False):
        self.docs[query["_id"]] = dict(doc)

    def delete_many(self, query):
        for key in query["_id"]["$in"]:
            self.docs.pop(key, None)


NOW = dt.datetime(2026, 11, 29, 6, tzinfo=dt.timezone.utc)


def story(*ids, method="deterministic", hours_ago=1):
    return {
        "id": store._story_id(ids),
        "articleIds": sorted(ids),
        "companyKeys": ["wipro"],
        "title": "Wipro " + "".join(ids),
        "sources": [{"name": i, "url": f"https://example.com/{i}"} for i in ids],
        "sourceCount": len(ids),
        "publishedAt": NOW - dt.timedelta(hours=hours_ago),
        "dedupeMethod": method,
    }


class SaveStoryTest(unittest.TestCase):
    def setUp(self):
        self.stories = Stories()
        patcher = patch.object(
            store, "_db", lambda: {"watchlist_news_stories": self.stories})
        patcher.start()
        self.addCleanup(patcher.stop)

    def save(self, *rows, later=0):
        store.save_discovery(
            {"stories": list(rows)}, now=NOW + dt.timedelta(hours=later))
        return list(self.stories.docs.values())

    def test_grouped_story_replaces_the_single_one(self):
        self.save(story("a", hours_ago=5))
        docs = self.save(story("a", "b"), later=1)
        self.assertEqual([d["articleIds"] for d in docs], [["a", "b"]])
        self.assertEqual(docs[0]["sourceCount"], 2)
        self.assertEqual(docs[0]["createdAt"], NOW)
        self.assertEqual(docs[0]["publishedAt"], NOW - dt.timedelta(hours=5))
        self.assertEqual(docs[0]["expiresAt"], NOW + dt.timedelta(days=14, hours=1))
        self.assertNotIn("id", docs[0])

    def test_earlier_merge_survives_separate_pieces(self):
        self.save(story("a", "b", method="llm"))
        docs = self.save(story("a"), story("b"), later=1)
        self.assertEqual([d["articleIds"] for d in docs], [["a", "b"]])
        self.assertEqual(docs[0]["dedupeMethod"], "llm")
        self.assertEqual(len(docs[0]["sources"]), 2)

    def test_group_spanning_two_saved_stories_joins_them(self):
        self.save(story("a"), story("b"))
        docs = self.save(story("a", "b", "c"), later=1)
        self.assertEqual([d["articleIds"] for d in docs], [["a", "b", "c"]])

    def test_unrelated_and_repeated_stories(self):
        self.save(story("a"), story("z"))
        docs = self.save(story("a"), story("z"), later=1)
        self.assertEqual(sorted(d["articleIds"][0] for d in docs), ["a", "z"])
        self.assertTrue(all(d["createdAt"].replace(tzinfo=None) == NOW.replace(tzinfo=None)
                            for d in docs))


if __name__ == "__main__":
    unittest.main()

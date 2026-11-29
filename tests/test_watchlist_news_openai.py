import json
import os
import unittest
from unittest.mock import patch

import requests

from watchlist_news_free_sources import search_name
from watchlist_news_phase2 import (
    OPENAI_ENDPOINT, OpenAICompatibleClient, OpenAICompatibleEventReviewer,
    parse_llm_decision)
from watchlist_news_relevance import RelevanceFilter, build_relevance_filter


class Response:
    def __init__(self, content):
        self.content = content

    def raise_for_status(self):
        pass

    def json(self):
        return {"choices": [{"message": {"content": self.content}}]}


class Session:
    def __init__(self, *items):
        self.items, self.calls = list(items), []

    def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        item = self.items.pop(0)
        if isinstance(item, Exception):
            raise item
        return Response(item)


def client(*items):
    return OpenAICompatibleClient(
        api_key="test-key", endpoint=OPENAI_ENDPOINT, model="test-model",
        session=Session(*items),
    )


def article(title, keys=("titan",)):
    return {"id": title, "title": title, "companyKeys": list(keys)}


COMPANIES = [{"name": "Titan Company"}]


class OpenAITest(unittest.TestCase):
    def test_openai_key_alone_selects_openai(self):
        env = {"OPENAI_API_KEY": "k", "WATCHLIST_NEWS_LLM_MODEL": "m"}
        with patch.dict(os.environ, env, clear=True):
            llm = OpenAICompatibleClient()
        self.assertEqual(llm.endpoint, OPENAI_ENDPOINT)
        self.assertTrue(llm.configured())

    def test_openai_key_is_never_sent_to_another_host(self):
        env = {
            "OPENAI_API_KEY": "k",
            "WATCHLIST_NEWS_LLM_MODEL": "m",
            "WATCHLIST_NEWS_LLM_ENDPOINT": "https://openrouter.ai/api/v1/chat/completions",
        }
        with patch.dict(os.environ, env, clear=True):
            self.assertFalse(OpenAICompatibleClient().configured())

    def test_openai_payload_uses_supported_parameters(self):
        llm = client("{}")
        llm.complete("system", {"a": 1}, max_tokens=180)
        payload = llm.session.calls[0][1]["json"]
        self.assertIn("max_completion_tokens", payload)
        self.assertNotIn("max_tokens", payload)
        self.assertNotIn("temperature", payload)

    def test_duplicate_check_asks_for_numeric_confidence(self):
        llm = OpenAICompatibleEventReviewer(
            api_key="test-key", endpoint=OPENAI_ENDPOINT, model="test-model",
            session=Session('{"same_event":true,"confidence":0.9,"reason":"x"}'),
        )
        self.assertTrue(llm.review({})["sameEvent"])
        sent = llm.session.calls[0][1]["json"]["messages"][1]["content"]
        rules = " ".join(json.loads(sent)["rules"])
        self.assertIn("confidence is a number from 0 to 1", rules)
        self.assertIn('"same_event": true or false', rules)

    def test_unreadable_confidence_never_merges(self):
        decision = parse_llm_decision('{"same_event":true,"confidence":"high"}')
        self.assertFalse(decision["sameEvent"])

    def test_filter_keeps_approved_and_never_adds_companies(self):
        answer = json.dumps({"results": [
            {"index": 0, "companies": ["titan", "invented"]},
            {"index": 1, "companies": []},
        ]})
        kept, summary = RelevanceFilter(client(answer)).apply(
            [article("c"), article("b"), article("a")], COMPANIES)
        self.assertEqual([row["companyKeys"] for row in kept], [["titan"]])
        self.assertEqual(
            (summary["kept"], summary["rejected"], summary["held"]), (1, 1, 1))

    def test_failure_and_bad_answer_hold_articles_back(self):
        for item in (requests.ConnectionError("down"), "not json", "{}"):
            kept, summary = RelevanceFilter(client(item)).apply(
                [article("a")], COMPANIES)
            self.assertEqual(
                (kept, summary["held"], len(summary["errors"])), ([], 1, 1))

    def test_cap_and_batching(self):
        llm = client('{"results":[]}', '{"results":[]}')
        _, summary = RelevanceFilter(llm, maximum=25).apply(
            [article(str(i)) for i in range(30)], COMPANIES)
        self.assertEqual((len(llm.session.calls), summary["held"]), (2, 30))

    def test_off_by_default(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(build_relevance_filter())

    def test_search_name_drops_only_legal_suffix(self):
        self.assertEqual(search_name("Cipla Limited"), "Cipla")
        self.assertEqual(search_name("Reliance Industries Ltd."), "Reliance Industries")


if __name__ == "__main__":
    unittest.main()

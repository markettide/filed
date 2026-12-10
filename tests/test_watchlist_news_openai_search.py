import datetime as dt
import json
import unittest

import requests

from watchlist_news_openai_search import OpenAISearchSource, articles_from_answer, read_response

UTC = dt.timezone.utc
START = dt.datetime(2026, 11, 27, tzinfo=UTC)
END = dt.datetime(2026, 12, 4, tzinfo=UTC)
BATCH = [{"name": "Wipro Limited"}, {"name": "Infosys Ltd"}]


def body(articles, cited=(), consulted=()):
    return {"output": [
        {"type": "web_search_call",
         "action": {"type": "search", "sources": [{"url": u} for u in consulted]}},
        {"type": "message", "content": [{
            "type": "output_text",
            "text": "```json\n" + json.dumps({"articles": articles}) + "\n```",
            "annotations": [{"type": "url_citation", "url": u} for u in cited],
        }]},
    ]}


def item(company="Wipro", url="https://news.example/wipro-bp", day="2026-12-02", title="Wipro wins bp deal"):
    return {"company": company, "title": title, "publisher": "Example News",
            "published": day, "url": url}


class Response:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


class Session:
    def __init__(self, *items):
        self.items, self.calls = list(items), []

    def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        value = self.items.pop(0)
        if isinstance(value, Exception):
            raise value
        return Response(value)


class OpenAISearchTest(unittest.TestCase):
    def rows(self, payload):
        answer, seen = read_response(payload)
        return articles_from_answer(answer, seen, BATCH, START, END)

    def test_keeps_cited_or_consulted_links_only(self):
        payload = body(
            [item(), item(url="https://news.example/infy", company="Infosys"),
             item(url="https://made.up/link")],
            cited=["https://news.example/wipro-bp?utm_source=openai"],
            consulted=["https://news.example/infy"],
        )
        rows = self.rows(payload)
        self.assertEqual([r["url"] for r in rows],
                         ["https://news.example/wipro-bp", "https://news.example/infy"])
        self.assertEqual([r["companyKeys"] for r in rows], [["wipro"], ["infosys"]])
        self.assertEqual(rows[0]["description"], "")
        self.assertEqual(rows[0]["provider"], "openai_search")

    def test_drops_unknown_company_old_or_missing_date(self):
        url = "https://news.example/wipro-bp"
        payload = body([item(company="Tata Motors"), item(day="2026-10-01"),
                        item(day=""), item(title="")], cited=[url])
        self.assertEqual(self.rows(payload), [])

    def test_fetch_batches_rotates_and_reports_errors(self):
        url = "https://news.example/wipro-bp"
        session = Session(body([item()], cited=[url]), requests.ConnectionError("down"))
        source = OpenAISearchSource(api_key="k", model="m", session=session,
                                    companies_per_request=1, max_requests=2)
        result = source.fetch(BATCH + [{"name": "HDFC Bank Ltd"}], START, END)
        self.assertEqual(len(result["articles"]), 1)
        self.assertEqual(result["cache"]["nextCompanyIndex"], 2)
        self.assertEqual(len(result["errors"]), 1)
        sent = session.calls[0][1]["json"]
        self.assertEqual(sent["tools"][0]["type"], "web_search")
        self.assertEqual(sent["tools"][0]["user_location"]["country"], "IN")
        self.assertIn("web_search_call.action.sources", sent["include"])
        self.assertIn("Wipro", json.loads(sent["input"])["companies"])
        self.assertEqual(session.calls[0][0], "https://api.openai.com/v1/responses")

    def test_missing_key_makes_no_request(self):
        session = Session()
        result = OpenAISearchSource(api_key="", model="m", session=session).fetch(
            BATCH, START, END)
        self.assertEqual((session.calls, len(result["errors"])), ([], 1))

    def test_bad_json_is_an_error_not_a_crash(self):
        session = Session({"output": [{"type": "message", "content": [
            {"type": "output_text", "text": "no news", "annotations": []}]}]})
        result = OpenAISearchSource(api_key="k", model="m", session=session).fetch(
            BATCH, START, END)
        self.assertEqual((result["articles"], len(result["errors"])), ([], 1))


if __name__ == "__main__":
    unittest.main()

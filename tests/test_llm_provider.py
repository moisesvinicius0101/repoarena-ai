import threading
import unittest
from unittest.mock import patch

import httpx2
from openai import APITimeoutError, APIError, APIStatusError, RateLimitError

from app.llm_provider import GroqProvider, ProviderError


def make_rate_limit_error(headers=None, message="rate limit reached"):
    request = httpx2.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    response = httpx2.Response(
        429,
        request=request,
        headers=headers,
        text=message,
    )
    return RateLimitError(message, response=response, body=None)


class FakeCompletions:
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = 0
        self.call_times = []

    def create(self, **kwargs):
        self.calls += 1
        self.call_times.append(__import__("time").monotonic())
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, BaseException):
            raise outcome
        message = type("Message", (), {"content": outcome})()
        choice = type("Choice", (), {"message": message})()
        return type("Completion", (), {"choices": [choice]})()


class FakeChat:
    def __init__(self, completions):
        self.completions = completions


class FakeClient:
    def __init__(self, completions):
        self.chat = FakeChat(completions)


class GroqProviderTests(unittest.TestCase):
    def make_provider(self, outcomes, retries=3, retry_max_seconds=0.05):
        provider = GroqProvider(
            api_key="test",
            base_url="https://api.groq.com/openai/v1",
            model="test-model",
            timeout_seconds=5,
            max_retries=retries,
            retry_initial_seconds=0.01,
            retry_max_seconds=retry_max_seconds,
            min_interval_seconds=0,
            circuit_cooldown_seconds=0.1,
        )
        completions = FakeCompletions(outcomes)
        provider._client = FakeClient(completions)
        return provider, completions

    def test_retry_after_is_used(self):
        provider, completions = self.make_provider(
            [make_rate_limit_error({"retry-after": "7"}), '{"ok": true}'],
            retries=2,
            retry_max_seconds=7,
        )
        sleeps = []
        with patch("app.llm_provider.time.sleep", side_effect=lambda seconds: sleeps.append(seconds)):
            result = provider.generate("system", "user", 100)
        self.assertEqual(result.content, '{"ok": true}')
        self.assertEqual(completions.calls, 2)
        self.assertEqual(sleeps, [7.0])

    def test_daily_limit_is_not_retried_and_opens_circuit(self):
        provider, completions = self.make_provider(
            [make_rate_limit_error(message="daily requests limit reached")],
            retries=3,
        )
        with self.assertRaises(ProviderError) as ctx:
            provider.generate("system", "user", 100)
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(completions.calls, 1)
        with self.assertRaises(ProviderError) as circuit_error:
            provider.generate("system", "user", 100)
        self.assertIn("cooldown", circuit_error.exception.public_detail)

    def test_circuit_recovers_after_configured_cooldown(self):
        provider, completions = self.make_provider(
            [make_rate_limit_error(message="daily requests limit reached"), '{"ok": true}'],
            retries=3,
        )
        clock = [100.0]
        with patch("app.llm_provider.time.monotonic", side_effect=lambda: clock[0]), patch(
            "app.llm_provider.time.sleep", return_value=None
        ):
            with self.assertRaises(ProviderError):
                provider.generate("system", "user", 100)
            with self.assertRaises(ProviderError):
                provider.generate("system", "user", 100)
            clock[0] = 100.11
            result = provider.generate("system", "user", 100)
        self.assertEqual(result.content, '{"ok": true}')
        self.assertEqual(completions.calls, 2)

    def test_max_attempts_are_bounded(self):
        provider, completions = self.make_provider(
            [make_rate_limit_error(), make_rate_limit_error(), make_rate_limit_error()],
            retries=3,
        )
        with patch("app.llm_provider.time.sleep", return_value=None):
            with self.assertRaises(ProviderError) as ctx:
                provider.generate("system", "user", 100)
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(completions.calls, 3)

    def test_timeout_is_retried_then_reported(self):
        request = httpx2.Request("POST", "https://api.groq.com")
        provider, completions = self.make_provider(
            [APITimeoutError(request), APITimeoutError(request)],
            retries=2,
        )
        with patch("app.llm_provider.time.sleep", return_value=None):
            with self.assertRaises(ProviderError) as ctx:
                provider.generate("system", "user", 100)
        self.assertEqual(ctx.exception.status_code, 504)
        self.assertEqual(completions.calls, 2)

    def test_permanent_api_error_is_not_retried(self):
        request = httpx2.Request("POST", "https://api.groq.com")
        provider, completions = self.make_provider(
            [APIError("bad request", request=request, body=None)],
            retries=3,
        )
        with self.assertRaises(ProviderError) as ctx:
            provider.generate("system", "user", 100)
        self.assertEqual(ctx.exception.status_code, 502)
        self.assertEqual(completions.calls, 1)

    def test_temporary_5xx_is_retried(self):
        request = httpx2.Request("POST", "https://api.groq.com")
        response = httpx2.Response(503, request=request, text="temporarily unavailable")
        temporary_error = APIStatusError(
            "temporarily unavailable",
            response=response,
            body=None,
        )
        provider, completions = self.make_provider(
            [temporary_error, '{"ok": true}'],
            retries=2,
        )
        with patch("app.llm_provider.time.sleep", return_value=None):
            result = provider.generate("system", "user", 100)
        self.assertEqual(result.content, '{"ok": true}')
        self.assertEqual(completions.calls, 2)

    def test_minimum_interval_is_shared_across_threads(self):
        provider, completions = self.make_provider(['{"ok": true}'] * 2)
        provider._min_interval_seconds = 0.05
        completions.outcomes = ['{"ok": true}', '{"ok": true}']

        def call():
            provider.generate("system", "user", 100)

        threads = [threading.Thread(target=call), threading.Thread(target=call)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(completions.calls, 2)
        self.assertGreaterEqual(completions.call_times[1] - completions.call_times[0], 0.04)


class ModelFallbackTests(unittest.TestCase):
    def make_provider(self, outcomes):
        provider = GroqProvider(
            api_key="test",
            base_url="https://api.groq.com/openai/v1",
            model="first",
            fallback_models=["second"],
            timeout_seconds=5,
            max_retries=1,
            min_interval_seconds=0,
            circuit_cooldown_seconds=60,
            daily_cooldown_seconds=900,
        )
        completions = FakeCompletions(outcomes)
        provider._client = FakeClient(completions)
        return provider, completions

    def test_each_failure_type_falls_back_to_next_model(self):
        request = httpx2.Request("POST", "https://api.groq.com")

        def status_error(code):
            response = httpx2.Response(code, request=request)
            return APIStatusError("failed", response=response, body=None)

        def validator(content):
            if content != '{"ok": true}':
                raise ValueError("bad schema")

        failures = [
            make_rate_limit_error(),
            APITimeoutError(request),
            status_error(400),
            status_error(404),
            status_error(413),
            status_error(503),
            "not json",
            "",
        ]
        for failure in failures:
            with self.subTest(failure=repr(failure)):
                provider, completions = self.make_provider([failure, '{"ok": true}'])
                result = provider.generate("system", "user", 100, validator=validator)
                self.assertEqual(result.content, '{"ok": true}')
                self.assertEqual(completions.calls, 2)

    def test_exhausted_daily_quota_is_skipped_for_as_long_as_groq_asks(self):
        limit = make_rate_limit_error(message="tokens per day (TPD). Please try again in 7m12s.")
        provider, completions = self.make_provider([limit, "a", "b"])
        clock = [100.0]
        with patch("app.llm_provider.time.monotonic", side_effect=lambda: clock[0]):
            provider.generate("system", "user", 100)
            clock[0] += 120
            self.assertEqual(provider.generate("system", "user", 100).content, "b")
        self.assertEqual(completions.calls, 3)
        self.assertEqual(provider._circuit_open_until["first"], 100.0 + 432)


if __name__ == "__main__":
    unittest.main()


import random
import threading
import time
from dataclasses import dataclass
from typing import Any, Protocol

from openai import (
    APIError,
    APITimeoutError,
    APIStatusError,
    AuthenticationError,
    OpenAI,
    RateLimitError,
)


class ProviderError(RuntimeError):
    def __init__(self, public_detail: str, status_code: int = 502):
        super().__init__(public_detail)
        self.public_detail = public_detail
        self.status_code = status_code


@dataclass(frozen=True)
class ProviderResult:
    content: str


class LLMProvider(Protocol):
    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        max_output_tokens: int,
    ) -> ProviderResult:
        ...


def _headers_from_exception(error: BaseException) -> dict[str, str]:
    response = getattr(error, "response", None)
    headers = getattr(response, "headers", None)
    if headers is None:
        headers = getattr(error, "headers", None)
    if headers is None:
        return {}
    return {str(key).lower(): str(value) for key, value in headers.items()}


def _retry_after_seconds(error: BaseException) -> float | None:
    headers = _headers_from_exception(error)
    value = headers.get("retry-after")
    if not value:
        return None
    try:
        return max(0.0, float(value))
    except ValueError:
        try:
            parsed = time.strptime(value, "%a, %d %b %Y %H:%M:%S %Z")
            return max(0.0, time.mktime(parsed) - time.time())
        except (TypeError, ValueError, OverflowError):
            return None


def _daily_limit_evidence(error: BaseException) -> bool:
    headers = _headers_from_exception(error)
    header_text = " ".join(
        f"{key}={value}"
        for key, value in headers.items()
        if "limit" in key or "reset" in key
    ).lower()
    message = str(error).lower()
    combined = f"{header_text} {message}"
    return (
        "daily" in combined
        or "per day" in combined
        or "rpd" in combined
        or "tpd" in combined
    )


class GroqProvider:
    def __init__(
        self,
        api_key: str,
        base_url: str,
        model: str,
        timeout_seconds: float,
        max_retries: int = 3,
        retry_initial_seconds: float = 1.0,
        retry_max_seconds: float = 30.0,
        min_interval_seconds: float = 0.25,
        circuit_cooldown_seconds: float = 60.0,
        fallback_models: list[str] | tuple[str, ...] = (),
    ):
        if not api_key:
            raise ProviderError("AI provider is not configured.", 500)
        self._client = OpenAI(api_key=api_key, base_url=base_url, timeout=timeout_seconds)
        ordered_models = [model, *fallback_models]
        self._models = list(dict.fromkeys(m for m in ordered_models if m))
        self._max_retries = max(1, max_retries)
        self._retry_initial_seconds = retry_initial_seconds
        self._retry_max_seconds = retry_max_seconds
        self._min_interval_seconds = min_interval_seconds
        self._circuit_cooldown_seconds = circuit_cooldown_seconds
        self._interval_lock = threading.Lock()
        self._last_call_started = 0.0
        self._circuit_lock = threading.Lock()
        self._circuit_open_until: dict[str, float] = {}

    def _wait_for_call_interval(self) -> None:
        with self._interval_lock:
            now = time.monotonic()
            elapsed = now - self._last_call_started
            remaining = self._min_interval_seconds - elapsed
            if remaining > 0:
                time.sleep(remaining)
            self._last_call_started = time.monotonic()

    def _open_circuit(self, model: str) -> None:
        with self._circuit_lock:
            self._circuit_open_until[model] = time.monotonic() + self._circuit_cooldown_seconds

    def _circuit_is_open(self, model: str) -> bool:
        with self._circuit_lock:
            return time.monotonic() < self._circuit_open_until.get(model, 0.0)

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        max_output_tokens: int,
    ) -> ProviderResult:
        available_models = [m for m in self._models if not self._circuit_is_open(m)]
        if not available_models:
            raise ProviderError("AI provider rate limit cooldown is active.", 429)

        last_rate_error: ProviderError | None = None
        for model in available_models:
            last_error: BaseException | None = None
            for attempt in range(self._max_retries):
                self._wait_for_call_interval()
                try:
                    completion = self._client.chat.completions.create(
                        model=model,
                        response_format={"type": "json_object"},
                        messages=[
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                        temperature=0.2,
                        max_tokens=max_output_tokens,
                    )
                    content = completion.choices[0].message.content
                    if not content:
                        raise ProviderError("AI provider returned an empty response.", 502)
                    return ProviderResult(content=content)
                except AuthenticationError as error:
                    raise ProviderError("AI provider authentication failed.", 502) from error
                except APITimeoutError as error:
                    last_error = error
                    if attempt + 1 >= self._max_retries:
                        raise ProviderError("AI provider request timed out.", 504) from error
                except RateLimitError as error:
                    last_error = error
                    if _daily_limit_evidence(error):
                        self._open_circuit(model)
                        last_rate_error = ProviderError("AI provider daily rate limit reached.", 429)
                        break
                    if attempt + 1 >= self._max_retries:
                        self._open_circuit(model)
                        last_rate_error = ProviderError("AI provider rate limit reached.", 429)
                        break
                except APIStatusError as error:
                    status_code = getattr(error, "status_code", None)
                    if status_code is None:
                        response = getattr(error, "response", None)
                        status_code = getattr(response, "status_code", None)
                    if status_code == 413:
                        self._open_circuit(model)
                        last_rate_error = ProviderError("AI provider token limit reached.", 429)
                        break
                    if status_code == 408 or (isinstance(status_code, int) and status_code >= 500):
                        last_error = error
                        if attempt + 1 >= self._max_retries:
                            raise ProviderError("AI provider is temporarily unavailable.", 502) from error
                    else:
                        raise ProviderError("AI provider request failed.", 502) from error
                except APIError as error:
                    raise ProviderError("AI provider request failed.", 502) from error
                except Exception as error:
                    raise ProviderError("AI agent execution failed.", 502) from error

                retry_after = _retry_after_seconds(last_error) if last_error is not None else None
                if retry_after is not None:
                    delay = min(retry_after, self._retry_max_seconds)
                else:
                    delay = min(
                        self._retry_initial_seconds * (2**attempt),
                        self._retry_max_seconds,
                    )
                    delay *= random.uniform(0.8, 1.2)
                time.sleep(delay)

        if last_rate_error is not None:
            raise last_rate_error
        raise ProviderError("AI provider request failed.", 502)

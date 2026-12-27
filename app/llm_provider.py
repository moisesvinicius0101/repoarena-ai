
import logging
import random
import re
import threading
import time
from dataclasses import dataclass
from typing import Callable, Protocol

from openai import (
    APIConnectionError,
    APIError,
    APITimeoutError,
    APIStatusError,
    AuthenticationError,
    OpenAI,
    RateLimitError,
)

from app.config import LLM_MAX_CALLS_PER_DAY
from app.rate_limits import reserve_event
from fastapi import HTTPException


logger = logging.getLogger(__name__)
def _reserve_provider_call() -> None:
    try:
        reserve_event("provider_call", "server", [(86400, LLM_MAX_CALLS_PER_DAY, False)])
    except HTTPException as error:
        raise ProviderError("AI provider daily call budget reached.", 429) from error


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


def _suggested_wait_seconds(error: BaseException) -> float | None:
    """Wait requested by Groq: the Retry-After header or "try again in 7m12.5s"."""
    retry_after = _retry_after_seconds(error)
    if retry_after is not None:
        return retry_after
    match = re.search(r"try again in ((?:[\d.]+(?:ms|h|m|s))+)", str(error), re.IGNORECASE)
    if not match:
        return None
    units = {"h": 3600.0, "m": 60.0, "s": 1.0, "ms": 0.001}
    return sum(
        float(value) * units[unit.lower()]
        for value, unit in re.findall(r"([\d.]+)(ms|h|m|s)", match.group(1), re.IGNORECASE)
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
        daily_cooldown_seconds: float | None = None,
    ):
        if not api_key:
            raise ProviderError("AI provider is not configured.", 500)
        self._client = OpenAI(
            api_key=api_key,
            base_url=base_url,
            timeout=timeout_seconds,
            # Retries are handled here; the SDK default (2) would multiply them.
            max_retries=0,
        )
        ordered_models = [model, *fallback_models]
        self._models = list(dict.fromkeys(m for m in ordered_models if m))
        self._max_retries = max(1, max_retries)
        self._retry_initial_seconds = retry_initial_seconds
        self._retry_max_seconds = retry_max_seconds
        self._min_interval_seconds = min_interval_seconds
        self._circuit_cooldown_seconds = circuit_cooldown_seconds
        self._interval_lock = threading.Lock()
        self._last_call_started = 0.0
        self._daily_cooldown_seconds = (
            circuit_cooldown_seconds if daily_cooldown_seconds is None else daily_cooldown_seconds
        )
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

    def _open_circuit(self, model: str, seconds: float) -> None:
        with self._circuit_lock:
            self._circuit_open_until[model] = time.monotonic() + seconds

    def _circuit_is_open(self, model: str) -> bool:
        with self._circuit_lock:
            return time.monotonic() < self._circuit_open_until.get(model, 0.0)

    def _backoff(self, attempt: int, error: BaseException) -> None:
        retry_after = _retry_after_seconds(error)
        if retry_after is not None:
            delay = min(retry_after, self._retry_max_seconds)
        else:
            delay = min(self._retry_initial_seconds * (2**attempt), self._retry_max_seconds)
            delay *= random.uniform(0.8, 1.2)
        time.sleep(delay)

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        max_output_tokens: int,
        validator: Callable[[str], None] | None = None,
    ) -> ProviderResult:
        """Try each model in order until one returns a usable response.

        `validator` raises ValueError when the content is not acceptable.
        """
        available_models = [m for m in self._models if not self._circuit_is_open(m)]
        if not available_models:
            raise ProviderError("AI provider rate limit cooldown is active.", 429)

        rate_error: ProviderError | None = None
        failure = ProviderError("AI provider request failed.", 502)
        for index, model in enumerate(available_models):
            try:
                return self._generate_with_model(
                    model,
                    system_prompt,
                    user_prompt,
                    max_output_tokens,
                    validator,
                    has_fallback=index + 1 < len(available_models),
                )
            except ProviderError as error:
                # A bad API key fails the same way on every model.
                if error.public_detail in {
                    "AI provider authentication failed.",
                    "AI provider daily call budget reached.",
                }:
                    raise
                logger.warning("Model %s failed: %s", model, error.public_detail)
                failure = error
                if error.status_code == 429:
                    rate_error = error

        # A rate limit is the most useful answer: the caller can try again later.
        raise rate_error or failure

    def _generate_with_model(
        self,
        model: str,
        system_prompt: str,
        user_prompt: str,
        max_output_tokens: int,
        validator: Callable[[str], None] | None,
        has_fallback: bool,
    ) -> ProviderResult:
        for attempt in range(self._max_retries):
            last_attempt = attempt + 1 >= self._max_retries
            self._wait_for_call_interval()
            _reserve_provider_call()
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
                if validator is not None:
                    try:
                        validator(content)
                    except ValueError as error:
                        raise ProviderError(
                            "AI provider returned a response with an invalid schema.", 502
                        ) from error
                return ProviderResult(content=content)
            except ProviderError:
                raise
            except AuthenticationError as error:
                raise ProviderError("AI provider authentication failed.", 502) from error
            except RateLimitError as error:
                daily = _daily_limit_evidence(error)
                wait = _suggested_wait_seconds(error)
                # Retrying is pointless for daily quotas or waits longer than we accept.
                if daily or last_attempt or (wait or 0) > self._retry_max_seconds:
                    base = self._daily_cooldown_seconds if daily else self._circuit_cooldown_seconds
                    self._open_circuit(model, wait if wait is not None else base)
                    detail = "daily rate limit" if daily else "rate limit"
                    raise ProviderError(f"AI provider {detail} reached.", 429) from error
                self._backoff(attempt, error)
            except APITimeoutError as error:
                # Another model is a better use of time than waiting for this one again.
                if has_fallback or last_attempt:
                    raise ProviderError("AI provider request timed out.", 504) from error
                self._backoff(attempt, error)
            except (APIStatusError, APIConnectionError) as error:
                status_code = getattr(error, "status_code", None)
                if status_code == 413:
                    # Only this request is too big, so the model stays available.
                    raise ProviderError("AI provider token limit reached.", 429) from error
                temporary = status_code is None or status_code == 408 or status_code >= 500
                if not temporary:
                    # For example 404 (retired model) or 400 json_validate_failed.
                    raise ProviderError("AI provider request failed.", 502) from error
                if last_attempt:
                    raise ProviderError("AI provider is temporarily unavailable.", 502) from error
                self._backoff(attempt, error)
            except APIError as error:
                raise ProviderError("AI provider request failed.", 502) from error
            except Exception as error:
                logger.exception("Unexpected failure calling model %s", model)
                raise ProviderError("AI agent execution failed.", 502) from error
        raise ProviderError("AI provider request failed.", 502)

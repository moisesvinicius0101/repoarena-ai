"""Rolling, process-local limits for each endpoint."""

import time
from collections import Counter, deque
from threading import Lock

from fastapi import HTTPException, Request


class HourlyLimit:
    def __init__(self, name: str, ip_limit: int, user_limit: int):
        self.name = name
        self.ip_limit = ip_limit
        self.user_limit = user_limit
        self._lock = Lock()
        self._requests: deque[tuple[float, str, str | None]] = deque()
        self._ips: Counter[str] = Counter()
        self._users: Counter[str] = Counter()

    def check(self, request: Request, uid: str | None) -> None:
        ip = request.client.host if request.client else "unknown"
        with self._lock:
            now = time.monotonic()
            while self._requests and self._requests[0][0] <= now - 3600:
                _, old_ip, old_uid = self._requests.popleft()
                self._ips[old_ip] -= 1
                if not self._ips[old_ip]:
                    del self._ips[old_ip]
                if old_uid is not None:
                    self._users[old_uid] -= 1
                    if not self._users[old_uid]:
                        del self._users[old_uid]

            # Charge neither budget if the other one is exhausted.
            if self._ips[ip] >= self.ip_limit or (
                uid is not None and self._users[uid] >= self.user_limit
            ):
                raise HTTPException(429, f"{self.name} request limit reached.")
            self._requests.append((now, ip, uid))
            self._ips[ip] += 1
            if uid is not None:
                self._users[uid] += 1

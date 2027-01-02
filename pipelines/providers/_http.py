"""Requests to public sources that need no key and no name."""

import time
from collections.abc import Callable, Sequence

import httpx2 as httpx

WAITS = (30, 120, 600)  # seconds after a 429 (spec 03, section 3.3)
AGENT = "personal-research"

type Get = Callable[[str], bytes]


class SourceError(Exception):
    """The source did not give its data. The text is safe to print and to store.

    `status` is the number of an answer that was not 200, or None if the problem is another one.
    """

    def __init__(self, text: str, status: int | None = None) -> None:
        super().__init__(text)
        self.status = status


def make_get(
    transport: httpx.BaseTransport | None = None,
    sleep: Callable[[float], None] = time.sleep,
    *,
    agent: str = AGENT,
    waits: Sequence[float] = WAITS,
    timeout: float = 60,
    limit: int | None = None,
) -> Get:
    """No redirects to another place, and no proxy or .netrc from the environment.

    `waits` are the seconds before each new try after a 429, empty for no new try. `limit` is how
    many bytes an answer may have.
    """
    http = httpx.Client(
        headers={"User-Agent": agent},
        timeout=timeout,
        transport=transport,
        follow_redirects=False,
        trust_env=False,
    )

    def get(url: str) -> bytes:
        for wait in (*waits, None):
            try:
                with http.stream("GET", url) as response:
                    if response.status_code == 200:
                        return _body(response, limit)
            except httpx.TimeoutException:
                raise SourceError("timeout") from None
            except httpx.HTTPError as error:
                raise SourceError(f"no connection ({type(error).__name__})") from None
            if response.status_code != 429 or wait is None:
                break
            sleep(wait)
        raise SourceError(f"status {response.status_code}", response.status_code)

    return get


def _body(response: httpx.Response, limit: int | None) -> bytes:
    """Counted after it is unpacked, so that a small answer cannot become a very large one."""
    body = bytearray()
    for part in response.iter_bytes():
        body += part
        if limit is not None and len(body) > limit:
            raise SourceError(f"the answer has more than {limit:,} bytes")
    return bytes(body)

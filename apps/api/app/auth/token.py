"""The token that the web makes for the owner after the login (spec 05, section 1)."""

import os
from collections.abc import Sequence

import jwt

from app.errors import OWNER_ONLY, UNAUTHENTICATED, ApiError
from app.startup import SIGNING_KEY, owner_id

ALGORITHM = "HS256"
ISSUER = "quanttouchstone-web"
AUDIENCE = "quanttouchstone-api"
CLAIMS = ("sub", "role", "iss", "aud", "exp")


def need_owner(headers: Sequence[str]) -> None:
    """`headers`: every `Authorization` that was sent.

    A token that cannot be trusted is a 401 and never the demo. A good one of somebody else is a
    403. No error says what was wrong, and nothing of the token is in it.
    """
    try:
        (header,) = headers
        scheme, token = header.split(" ")
        if scheme.lower() != "bearer":
            raise ValueError
        claims = jwt.decode(
            token,
            os.environ[SIGNING_KEY].strip(),
            algorithms=[ALGORITHM],
            issuer=ISSUER,
            audience=AUDIENCE,
            options={"require": list(CLAIMS), "strict_aud": True},
        )
    except ValueError, jwt.PyJWTError:
        raise ApiError(UNAUTHENTICATED) from None
    owner = owner_id(os.environ)
    if owner is None or claims["role"] != "owner" or claims["sub"] != owner:
        raise ApiError(OWNER_ONLY)

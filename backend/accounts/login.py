"""Checks who sends a request. Supabase handles the login itself, and gives the user a token.

A token is signed, so it can be checked here without asking Supabase each time. Tokens and email
addresses are never logged.
"""
import os
from dataclasses import dataclass
from functools import cache
from typing import Annotated

import jwt
from dotenv import dotenv_values
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from backend.settings import ROOT, UNAVAILABLE, AppError, settings

PLEASE_LOG_IN = "Please log in to ApplyPorter."
SIGNED_WITH = ["ES256", "RS256"]  # never HS256, for which the public key could be misused


@dataclass(frozen=True)
class User:
    """Someone who is logged in. The token lets the database check it again."""
    id: str
    token: str


def supabase(name):
    """SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY. Both may be known to everyone."""
    value = (os.environ.get(name) or dotenv_values(ROOT / ".env").get(name) or "").strip()
    if not value:
        raise AppError(UNAVAILABLE, f"No {name} found. Add it to the .env file and restart server.py; "
                                    "docs/portal.md says where to find it.", 503)
    return value.rstrip("/")


@cache
def signing_keys():
    """The public keys with which tokens can be checked. They are kept for a few minutes."""
    return jwt.PyJWKClient(f"{supabase('SUPABASE_URL')}/auth/v1/.well-known/jwks.json", timeout=10)


def read_token(token):
    """The user to whom a token belongs. Raises AppError if it is false or too old."""
    try:
        key = signing_keys().get_signing_key_from_jwt(token).key
        content = jwt.decode(token, key, algorithms=SIGNED_WITH, audience="authenticated", leeway=10,
                             issuer=f"{supabase('SUPABASE_URL')}/auth/v1",
                             options={"require": ["exp", "sub", "aud", "iss"]})
    except jwt.PyJWKClientConnectionError:
        raise AppError(UNAVAILABLE, "Supabase cannot be reached. Start it with: npm --prefix web run supabase", 503)
    except jwt.PyJWTError:
        raise AppError(PLEASE_LOG_IN, status=401)
    return User(content["sub"], token)


def signed_in(sent: Annotated[HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))]):
    """For every address that needs a login. Returns the user."""
    if not sent:
        raise AppError(PLEASE_LOG_IN, status=401)
    return read_token(sent.credentials)


def may_use_ai(sent: Annotated[HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))]):
    """For the addresses that fill in forms. They need a login, unless a developer switched that off."""
    return signed_in(sent) if settings()["server"]["login"] == "yes" else None


def login_details():
    """What the extension needs for its login, or None if none is needed."""
    if settings()["server"]["login"] == "no":
        return None
    return {"url": supabase("SUPABASE_URL"), "key": supabase("SUPABASE_PUBLISHABLE_KEY"),
            "portal": settings()["server"]["portal"]}

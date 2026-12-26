"""The login: one for the portal and the extension. The user logs in with Supabase in the portal, which
hands the two tokens over to this server. They go into cookies that only the browser and this server
can read, so nothing is stored here.

The first token proves for an hour who the user is. It is signed, so it can be checked here without
asking Supabase each time. The second one gets a new first one. Only this server does that. Tokens
and email addresses are never logged.
"""
import os
import time
from dataclasses import dataclass
from functools import cache
from typing import Annotated

import httpx
import jwt
from dotenv import dotenv_values
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel

from backend.settings import ROOT, UNAVAILABLE, AppError, settings

PLEASE_LOG_IN = "Please log in to ApplyPorter."
NO_SUPABASE = "Supabase cannot be reached. Start it with: npm --prefix web run supabase"
SIGNED_WITH = ["ES256", "RS256"]  # never HS256, for which the public key could be misused
ACCESS, REFRESH = "applyporter-access", "applyporter-refresh"  # the names of the cookies
KEPT = 400 * 24 * 3600  # seconds; browsers keep no cookie longer
router = APIRouter()


@dataclass(frozen=True)
class User:
    """Someone who is logged in. The token lets the database check it again."""
    id: str
    email: str
    token: str


class Session(BaseModel):
    """What Supabase gives the portal after a login."""
    access_token: str
    refresh_token: str


class Person(BaseModel):
    """What the portal and the extension may know about the login. Never a token."""
    id: str
    email: str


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
        raise AppError(UNAVAILABLE, NO_SUPABASE, 503)
    except jwt.PyJWTError:
        raise AppError(PLEASE_LOG_IN, status=401)
    return User(content["sub"], content.get("email", ""), token)


# ---------- The cookies ----------

def keep(response, access, refresh):
    """Put both tokens into cookies. The first one goes a minute before it ends, so that it is renewed in time."""
    left = jwt.decode(access, options={"verify_signature": False})["exp"] - time.time() - 60
    secure = settings()["server"]["portal"].startswith("https:")
    for name, token, seconds in ((ACCESS, access, max(int(left), 0)), (REFRESH, refresh, KEPT)):
        response.set_cookie(name, token, max_age=seconds, httponly=True, samesite="strict", secure=secure)


def forget(response):
    """Remove both cookies."""
    for name in (ACCESS, REFRESH):
        response.delete_cookie(name, httponly=True, samesite="strict")


async def ask_supabase(path, token=None, **body):
    """Send something to the login service."""
    headers = {"apikey": supabase("SUPABASE_PUBLISHABLE_KEY")} | ({"Authorization": f"Bearer {token}"} if token else {})
    async with httpx.AsyncClient(timeout=10) as http:
        return await http.post(f"{supabase('SUPABASE_URL')}/auth/v1/{path}", headers=headers, json=body)


async def renew(refresh):
    """New tokens, or None if the login has ended. Several requests may ask at the same time: for a few
    seconds, Supabase gives all of them the same ones."""
    reply = await ask_supabase("token?grant_type=refresh_token", refresh_token=refresh)
    if reply.status_code in (400, 401, 403, 404):
        return None
    return reply.raise_for_status().json()


async def with_login(request, call_next):
    """Answer a request, with a renewed login if that is needed. Replies with an error carry it too."""
    state = request.state
    state.token, state.unreachable = request.cookies.get(ACCESS), False
    old, new = request.cookies.get(REFRESH), None
    renewing = old and not state.token
    if renewing:
        try:
            new = await renew(old)
            state.token = new and new["access_token"]
        except (httpx.HTTPError, AppError):
            state.unreachable = True  # this is no logout; signed_in() says so
    response = await call_next(request)
    if renewing and not state.unreachable and "set-cookie" not in response.headers:  # a login or logout counts more
        keep(response, new["access_token"], new["refresh_token"]) if new else forget(response)
    return response


# ---------- Who may do what ----------

def signed_in(request: Request):
    """For every address that needs a login. Returns the user."""
    if request.state.unreachable:
        raise AppError(UNAVAILABLE, NO_SUPABASE, 503)
    if not request.state.token:
        raise AppError(PLEASE_LOG_IN, status=401)
    return read_token(request.state.token)


SignedIn = Annotated[User, Depends(signed_in)]


def may_use_ai(request: Request):
    """For the in-depth AI tasks. They need a login, unless a developer switched that off."""
    return signed_in(request) if settings()["server"]["login"] == "yes" else None


def has_login(request: Request) -> bool:
    """Whether the in-depth AI tasks are open to this request, for addresses that also work without a login.
    A login that has ended or cannot be checked counts as none."""
    try:
        may_use_ai(request)
    except AppError:
        return False
    return True


@router.get("/session")
def who(user: SignedIn) -> Person:
    """Who is logged in."""
    return Person(id=user.id, email=user.email)


@router.post("/session")
def log_in(session: Session, response: Response) -> Person:
    """Take over a login that Supabase just gave the portal."""
    user = read_token(session.access_token)
    keep(response, session.access_token, session.refresh_token)
    return who(user)


@router.delete("/session", status_code=204)
async def log_out(request: Request, response: Response) -> None:
    """End this login, for the portal and the extension."""
    forget(response)
    if request.state.token:
        try:
            await ask_supabase("logout?scope=local", request.state.token)
        except httpx.HTTPError:
            pass  # without its cookies, this browser is logged out anyway

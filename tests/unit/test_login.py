"""Who may use the server, without the real Supabase. tests/portal/ has the tests with it."""
import time
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import Response
from fastapi.testclient import TestClient
from test_model import config  # noqa: F401  (a fixture)

import server
from backend.accounts import login
from backend.settings import AppError, settings
from backend.tracking.applications import harmless, same_job

KEY = ec.generate_private_key(ec.SECP256R1())
RIGHT = {"sub": "user-1", "aud": "authenticated", "iss": "http://supabase.example/auth/v1"}


@pytest.fixture
def client(config, monkeypatch):  # noqa: F811
    """A server that needs a login, with a signing key of our own."""
    config("")
    server.app.dependency_overrides.pop(login.may_use_ai)

    class Keys:
        def get_signing_key_from_jwt(self, token):
            jwt.get_unverified_header(token)
            return type("Key", (), {"key": KEY.public_key()})
    monkeypatch.setattr(login, "signing_keys", Keys)
    return TestClient(server.app, base_url="http://localhost", headers={"Origin": "http://localhost:5173"})


def ask(client, key=KEY, algorithm="ES256", **changes):
    content = {name: value for name, value in (RIGHT | {"exp": time.time() + 60} | changes).items() if value is not None}
    token = jwt.encode(content, key, algorithm=algorithm)
    return client.post("/knowledge/join", json={"files": []}, headers={"Cookie": f"{login.ACCESS}={token}"}).status_code


def test_only_real_tokens_are_accepted(client):
    assert ask(client) == 200
    for wrong in ({"exp": time.time() - 60}, {"exp": None}, {"aud": "anon"}, {"sub": None}, {"iss": "http://evil.example/auth/v1"},
                  {"key": ec.generate_private_key(ec.SECP256R1())}, {"key": "x" * 32, "algorithm": "HS256"}):
        assert ask(client, **wrong) == 401, wrong
    assert client.post("/knowledge/join", json={"files": []}).status_code == 401


def test_a_form_can_be_filled_in_without_a_login_but_gets_no_drafts(client, monkeypatch):
    given = []
    monkeypatch.setattr(server, "answer_fields", lambda *_, drafts: given.append(drafts) or [])
    wrong, right = (jwt.encode(RIGHT | {"exp": time.time() + 60}, key, algorithm="ES256")
                    for key in (ec.generate_private_key(ec.SECP256R1()), KEY))
    for cookie in ({}, {"Cookie": f"{login.ACCESS}={wrong}"}, {"Cookie": f"{login.ACCESS}={right}"}):
        assert client.post("/answers", json={"profile": {"resume": {}}, "fields": []}, headers=cookie).status_code == 200
    # Supabase is down, and the first token has ended.
    monkeypatch.setattr(login, "renew", unreachable)
    ended = {"Cookie": f"{login.REFRESH}=x"}
    assert client.post("/answers", json={"profile": {"resume": {}}, "fields": []}, headers=ended).status_code == 200
    assert client.post("/draft", json={"profile": {"resume": {}}, "fields": []}, headers=ended).status_code == 503
    assert given == [False, False, True, False]


async def unreachable(_):
    raise AppError("Supabase is down")


def test_only_our_portal_and_extension_may_ask(client):
    for origin, reply in (("http://localhost:5173", 200), ("chrome-extension://x", 200), ("http://localhost:5174", 403),
                          ("https://evil.example", 403), ("", 403), ("null", 403)):
        assert client.post("/classify", json={"topics": {}}, headers={"Origin": origin}).status_code == reply, origin
        assert client.delete("/account", headers={"Origin": origin}).status_code == (401 if reply == 200 else reply), origin


def test_the_login_can_be_switched_off_only_in_dev_mode(client, config):  # noqa: F811
    config("[server]\nlogin = no")
    with pytest.raises(AppError, match="only allowed in dev mode"):
        settings()
    config("[app]\nmode = dev\n[server]\nlogin = no")
    assert client.post("/knowledge/join", json={"files": []}).status_code == 200
    assert client.get("/applications").status_code == 401  # the list always needs one
    assert client.get("/health").json()["login"] is None


def test_the_cookies_are_only_sent_encrypted_on_a_real_server(config):  # noqa: F811
    for portal, secure in (("http://localhost:5173", False), ("https://portal.example", True)):
        config(f"[server]\nportal = {portal}")
        reply = Response()
        login.keep(reply, jwt.encode({"exp": time.time() + 3600}, KEY, algorithm="ES256"), "refresh")
        cookies = reply.headers.getlist("set-cookie")
        assert len(cookies) == 2 and all(("Secure" in c) == secure and "HttpOnly" in c for c in cookies)


def test_only_filling_in_forms_works_without_a_login(client):
    free = {("GET", "/health"), ("POST", "/session"), ("DELETE", "/session"), *(("POST", path) for path in (
        "/resume", "/answers", "/sections", "/general", "/learn", "/classify", "/tidy", "/asks-for-letter"))}
    addresses = {(method.upper(), path) for path, methods in server.app.openapi()["paths"].items() for method in methods}
    assert free < addresses
    for method, path in addresses - free:
        reply = client.request(method, path.replace("{number}", str(uuid4())), json={} if method != "GET" else None)
        assert reply.status_code == 401, (method, path)
    for method, path in free:
        assert client.request(method, path).status_code != 401, (method, path)


def test_links_to_the_same_job():
    link = "https://jobs.example.com/1?id=7"
    for same in (f"{link}&utm_source=x", f"{link}#apply", "https://JOBS.example.com/1?gh_src=a&id=7"):
        assert same_job(same) == same_job(link)
    for other in ("https://jobs.example.com/1?id=8", "https://jobs.example.com/2?id=7"):
        assert same_job(other) != same_job(link)


@pytest.mark.parametrize("text, safe", [("=1+1", "'=1+1"), ("@x", "'@x"), ("Example Ltd", "Example Ltd"), ("", "")])
def test_spreadsheets_run_nothing(text, safe):
    assert harmless(text) == safe

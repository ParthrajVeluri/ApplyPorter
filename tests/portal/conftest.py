"""What the tests of logins, the portal and the list of applications share. They use the real Supabase
on this computer, and are skipped if it does not run: npm --prefix web run supabase."""
import fcntl
import os
import re
import shutil
import socket
import subprocess
import time
from pathlib import Path
from uuid import uuid4

import httpx
import jwt
import pytest
from dotenv import dotenv_values
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
ENV = dotenv_values(ROOT / ".env")
URL = ENV.get("SUPABASE_URL") or ""
KEY = {"apikey": ENV.get("SUPABASE_PUBLISHABLE_KEY") or ""}
MAIL = "http://127.0.0.1:54324/api/v1"
PASSWORD = "a long test password"
ACCESS, REFRESH = "applyporter-access", "applyporter-refresh"  # the cookies
JOB = {"company": "Example Ltd", "title": "Bus driver", "applied_on": "2031-03-02", "link": "https://jobs.example.com/1?id=7"}


def runs():
    """Whether Supabase runs here. Tests never touch one on the internet."""
    try:
        return "127.0.0.1" in URL and httpx.get(f"{URL}/auth/v1/health", headers=KEY, timeout=3).is_success
    except httpx.HTTPError:
        return False


@pytest.fixture(scope="session", autouse=True)
def supabase_runs():
    """Skips these tests if there is no Supabase to test with."""
    if not runs():
        pytest.skip("needs Supabase: npm --prefix web run supabase")


def ask(path, body, token=None):
    """Asks the login service of Supabase, like the portal does."""
    headers = KEY | ({"Authorization": f"Bearer {token}"} if token else {})
    return httpx.request("PUT" if path == "user" else "POST", f"{URL}/auth/v1/{path}", headers=headers, json=body)


def mailed_token(email, subject):
    """The token in the last email to this address with this subject."""
    for _ in range(50):
        for mail in httpx.get(f"{MAIL}/search", params={"query": f'to:"{email}"'}).json()["messages"]:
            if subject in mail["Subject"]:
                text = httpx.get(f"{MAIL}/message/{mail['ID']}").json()["HTML"]
                assert "http://localhost:5173/confirm?type=" in text
                return re.search(r"token_hash=([\w-]+)", text)[1]
        time.sleep(0.1)
    raise AssertionError("no email came")


def new_user():
    """Creates and confirms an account. Returns its email address and session."""
    email = f"{uuid4().hex}@example.com"
    assert ask("signup", {"email": email, "password": PASSWORD}).is_success
    session = ask("verify", {"type": "email", "token_hash": mailed_token(email, "Confirm")}).json()
    return email, session


class Client:
    """The portal of one user: sends requests to our server with the cookies of the login."""

    def __init__(self, port, token, origin=None):
        from backend.settings import settings
        origin = origin or settings()["server"]["portal"]  # another one while the portal fixture runs
        self.http = httpx.Client(base_url=f"http://localhost:{port}", timeout=30,
                                 headers={"Origin": origin}, cookies={ACCESS: token} if token else {})

    def __call__(self, method, path, body=None):
        return self.http.request(method, path, json=body)


@pytest.fixture(scope="module")
def users():
    """Two users with an account."""
    return [new_user(), new_user()]


@pytest.fixture(autouse=True)
def real_logins(monkeypatch):
    """The tests' block on model calls also blocks fetching the signing keys, so fetch them otherwise."""
    from backend.accounts import login
    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", lambda self: httpx.get(self.uri).json())
    login.signing_keys.cache_clear()


@pytest.fixture
def clients(users, server_port):
    """The portals of the two users, with empty lists."""
    found = [Client(server_port, session["access_token"]) for _, session in users]
    for client in found:
        for row in client("GET", "/applications").json():
            assert client("DELETE", f"/applications/{row['id']}").status_code == 204
    return found


@pytest.fixture(scope="session")
def portal(server_port):
    """The address of the portal, built from the files as they are now."""
    from backend.settings import settings
    with socket.socket() as free:
        free.bind(("localhost", 0))
        port = free.getsockname()[1]
    out = f"/tmp/applyporter-portal-{port}"
    vite = [str(ROOT / "web/node_modules/.bin/vite")]
    place = {"cwd": ROOT / "web", "env": os.environ | {"API_URL": f"http://localhost:{server_port}"}}
    with open("/tmp/applyporter-portal.lock", "w") as lock:  # Vite refuses two builds at the same time
        fcntl.flock(lock, fcntl.LOCK_EX)
        subprocess.run([*vite, "build", "--outDir", out], check=True, capture_output=True, **place)
    # each test run shows its own folder at its own port, so several previews can run together
    preview = [*vite, "preview", "--bypass-lock", "--strictPort", "--outDir", out, "--port", str(port)]
    running = subprocess.Popen(preview, stdout=subprocess.DEVNULL, **place)
    address = f"http://localhost:{port}"
    before = settings()["server"]["portal"]
    settings()["server"]["portal"] = address
    for _ in range(100):
        try:
            httpx.get(address)
            break
        except httpx.HTTPError:
            time.sleep(0.1)
    yield address
    settings()["server"]["portal"] = before
    running.terminate()
    running.wait()
    shutil.rmtree(out)


@pytest.fixture(scope="module")
def chromium():
    """One browser for all tests of one file."""
    with sync_playwright() as p:
        browser = p.chromium.launch()
        yield browser
        browser.close()


@pytest.fixture
def page(chromium, portal):
    """A fresh visitor. Fails the test if the page has an error."""
    context = chromium.new_context(viewport={"width": 1280, "height": 800}, base_url=portal, accept_downloads=True)
    page = context.new_page()
    problems = []
    page.on("pageerror", lambda err: problems.append(str(err)))
    yield page
    context.close()
    assert problems == []


def log_in(page, email, password=PASSWORD):
    page.goto("/login")
    enter_login(page, email, password)


def enter_login(page, email, password=PASSWORD):
    """Fills in the login page, which is open already."""
    page.get_by_label("Email").fill(email)
    page.get_by_label("Password").fill(password)
    page.get_by_role("button", name="Log in").click()


@pytest.fixture
def me(page):
    """Someone who is logged in, with a new account."""
    email, _ = new_user()
    log_in(page, email)
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    return email

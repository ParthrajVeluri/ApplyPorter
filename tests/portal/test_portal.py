"""The portal in a browser: login, the list, the board and the settings."""
from uuid import uuid4

import httpx
import pytest
from playwright.sync_api import expect, sync_playwright
from portal.conftest import JOB, KEY, PASSWORD, URL, mailed_token, new_user


@pytest.fixture(scope="module")
def chromium():
    """One browser for all tests of this file."""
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


def add(page, company, title="Bus driver", link=""):
    page.get_by_role("button", name="Add", exact=True).click()
    form = page.get_by_role("dialog")
    form.get_by_label("Company").fill(company)
    form.get_by_label("Job title").fill(title)
    form.get_by_label("Link").fill(link)
    form.get_by_role("button", name="Add application").click()


def set_status(page, company, status):
    page.get_by_role("button", name=f"at {company}: ").click()
    page.get_by_role("menuitem", name=status).click()


def test_sign_up_confirm_and_log_out(page):
    email = f"{uuid4().hex}@example.com"
    page.goto("/")
    page.wait_for_url("**/login")
    page.get_by_role("link", name="Create an account").click()
    page.get_by_label("Email").fill(email)
    page.get_by_label("Password").fill("short")
    page.get_by_role("button", name="Create account").click()
    expect(page.get_by_text("at least 8 characters")).to_be_visible()
    page.get_by_label("Password").fill(PASSWORD)
    page.get_by_role("button", name="Create account").click()
    expect(page.get_by_text("Check your email")).to_be_visible()
    token = mailed_token(email, "Confirm")
    page.goto(f"/confirm?type=email&token_hash={token}")
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    page.get_by_role("button", name="Account").click()
    page.get_by_role("menuitem", name="Log out").click()
    page.wait_for_url("**/login")
    page.goto(f"/confirm?type=email&token_hash={token}")
    expect(page.get_by_text("expired or was used before")).to_be_visible()


def test_wrong_password_and_a_new_one(page):
    email, _ = new_user()
    log_in(page, email, "not the password")
    expect(page.get_by_text("not right")).to_be_visible()
    page.get_by_role("link", name="Forgot password?").click()
    expect(page.get_by_role("heading", name="Forgot your password?")).to_be_visible()
    page.get_by_label("Email").fill(email)
    page.get_by_role("button", name="Send link").click()
    expect(page.get_by_text("Check your email")).to_be_visible()
    page.goto(f"/confirm?type=recovery&token_hash={mailed_token(email, 'password')}")
    page.get_by_label("New password").fill("another long password")
    page.get_by_role("button", name="Save password").click()
    expect(page.get_by_text("Nothing here yet")).to_be_visible()


def test_add_change_and_delete(page, me):
    add(page, "Example Ltd", link="jobs.example.com/1")
    expect(page.get_by_role("button", name="Example Ltd", exact=True)).to_be_visible()
    add(page, "Example Limited", link="https://jobs.example.com/1?utm_source=x")
    expect(page.get_by_text("You already track this link")).to_be_visible()
    page.get_by_role("button", name="Add it anyway").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(page.get_by_role("button", name="Example Limited", exact=True)).to_be_visible()

    set_status(page, "Example Ltd", "Interviewing")
    expect(page.get_by_role("radio", name="Interviewing 1")).to_be_visible()
    page.get_by_role("button", name="Example Ltd", exact=True).click()
    details = page.get_by_role("dialog")
    expect(details.get_by_role("listitem")).to_have_count(2)
    expect(details.get_by_role("link", name="Job page")).to_have_attribute("href", "https://jobs.example.com/1")
    details.get_by_label("Job title").fill("Tram driver")
    details.get_by_role("button", name="Save changes").click()
    expect(details.get_by_role("heading", name="Tram driver")).to_be_visible()
    details.get_by_role("button", name="Delete application").click()
    page.get_by_role("alertdialog").get_by_role("button", name="Delete").click()
    expect(page.get_by_role("button", name="Example Ltd", exact=True)).to_have_count(0)
    page.reload()
    expect(page.get_by_role("button", name="Example Limited", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="Example Ltd", exact=True)).to_have_count(0)


def test_a_refused_change_is_taken_back(page, me):
    add(page, "Example Ltd")
    page.route("**/api/applications/*", lambda route: route.fulfill(status=503, json={"error": "Not available right now."}))
    set_status(page, "Example Ltd", "Offer")
    expect(page.get_by_text("Not available right now.")).to_be_visible()
    expect(page.get_by_role("button", name="at Example Ltd: Applied")).to_be_visible()


def test_board(page, me):
    add(page, "Example Ltd")
    page.get_by_role("radio", name="Board").click()
    # The table has a button with the same name, until the board has loaded.
    card = page.get_by_role("region", name="Applied").get_by_role("button", name="Example Ltd", exact=True)
    target = page.get_by_role("region", name="Offer")
    expect(card).to_be_visible()
    start, end = card.bounding_box(), target.bounding_box()
    page.mouse.move(start["x"] + 20, start["y"] + 8)
    page.mouse.down()
    page.mouse.move(end["x"] + 60, end["y"] + 90, steps=12)
    page.mouse.up()
    expect(target.get_by_role("button", name="Example Ltd", exact=True)).to_be_visible()
    expect(page.get_by_role("dialog")).to_have_count(0)  # dragging is not clicking
    menu = page.get_by_role("button", name="at Example Ltd: Offer")  # the same with the keyboard
    menu.focus()
    page.keyboard.press("Enter")
    page.get_by_role("menuitem", name="Rejected").press("Enter")
    expect(page.get_by_role("region", name="Rejected").get_by_role("button", name="Example Ltd", exact=True)).to_be_visible()
    page.reload()
    expect(page.get_by_role("region", name="Rejected").get_by_role("button", name="Example Ltd", exact=True)).to_be_visible()


def test_many_applications_stay_fast(page):
    email, session = new_user()
    rows = [{"company": f"Company {n:03}", "title": JOB["title"], "applied_on": f"2031-01-{n % 28 + 1:02}",
             "status": ("applied", "rejected")[n % 2]} for n in range(1200)]
    headers = KEY | {"Authorization": f"Bearer {session['access_token']}"}
    assert httpx.post(f"{URL}/rest/v1/applications", headers=headers, json=rows).is_success
    log_in(page, email)
    expect(page.get_by_role("radio", name="All 1200")).to_be_visible()  # more than the database gives at once
    assert page.locator("tbody tr").count() < 60
    took = page.evaluate("""async () => {
        const box = document.querySelector('input[type=search]'), start = performance.now();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, 'company 777');
        box.dispatchEvent(new Event('input', { bubbles: true }));
        while (document.querySelectorAll('tbody tr').length !== 1) await new Promise(requestAnimationFrame);
        return performance.now() - start; }""")
    assert took < 500
    page.get_by_role("searchbox").fill("")
    page.get_by_role("button", name="Company", exact=True).click()
    expect(page.locator("tbody tr").first).to_contain_text("Company 000")
    page.keyboard.press("End")
    expect(page.get_by_role("button", name="Company 1199", exact=True)).to_be_visible()


def test_settings(page, me):
    add(page, "Example Ltd")
    expect(page.get_by_role("button", name="Example Ltd", exact=True)).to_be_visible()
    page.goto("/settings")
    expect(page.get_by_text(me)).to_be_visible()
    with page.expect_download() as download:
        page.get_by_role("button", name="Export").click()
    assert "Example Ltd" in download.value.path().read_text(encoding="utf-8")
    page.get_by_role("button", name="Delete account").click()
    page.get_by_role("button", name="Delete everything").click()
    page.wait_for_url("**/login")
    log_in(page, me)
    expect(page.get_by_text("not right")).to_be_visible()

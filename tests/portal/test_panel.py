"""Login and "I submitted this" in the real extension."""
import pytest
from browser.test_extension import browser, open_panel, show_tab  # noqa: F401  (a fixture)
from playwright.sync_api import expect
from portal.conftest import PASSWORD, Client, new_user

from backend.settings import settings

ANYONE = {"contact": {"name": "Test Person", "email": "test@example.com", "phone": None, "location": None, "links": []},
          "summary": None, "education": [], "experience": [], "projects": [], "skills": [], "certifications": [],
          "other_sections": []}
JOB_DATA = """() => { const s = document.createElement('script'); s.type = 'application/ld+json';
    s.textContent = JSON.stringify({ '@graph': [{ '@type': 'JobPosting', title: 'Route planner',
        hiringOrganization: { '@type': 'Organization', name: 'Example Ltd' } }] });
    document.head.append(s); }"""


@pytest.fixture(autouse=True)
def login_needed(monkeypatch):
    """The other tests of the extension work without a login."""
    monkeypatch.setitem(settings()["server"], "login", "yes")


def test_login_fill_and_add(browser, server_port):  # noqa: F811
    email, session = new_user()
    client = Client(server_port, session["access_token"])
    page, panel = open_panel(browser, browser.site)
    panel.evaluate("resume => chrome.storage.session.set({ resume })", ANYONE)
    panel.reload()
    expect(panel.locator("#login")).to_be_visible()
    expect(panel.locator("#fill")).to_be_hidden()
    panel.fill("#email", email)
    panel.fill("#password", "not the password")
    panel.click("#log-in")
    expect(panel.locator("#message")).to_contain_text("not right")
    panel.fill("#password", PASSWORD)
    panel.click("#log-in")
    expect(panel.locator("#fill")).to_be_visible()
    expect(panel.locator("#submitted")).to_be_hidden()

    page.evaluate(JOB_DATA)
    panel.click("#fill")
    expect(panel.locator("#progress")).to_contain_text("Done", timeout=60_000)
    assert client("GET", "/applications").json() == []  # nothing is added without the click
    panel.click("#submitted-start")
    expect(panel.locator("#job-company")).to_have_value("Example Ltd")
    expect(panel.locator("#job-title")).to_have_value("Route planner")
    panel.fill("#job-title", "Senior route planner")
    panel.click("#submitted-add")
    expect(panel.locator("#submitted-done")).to_contain_text("Added Senior route planner")
    [row] = client("GET", "/applications").json()
    assert (row["company"], row["source"], row["link"]) == ("Example Ltd", "extension", browser.site)

    panel.click("#fill")
    expect(panel.locator("#submitted-start")).to_be_visible(timeout=60_000)
    panel.click("#submitted-start")
    panel.click("#submitted-add")
    expect(panel.locator("#submitted-same")).to_contain_text("in your list already")
    assert len(client("GET", "/applications").json()) == 1

    panel.reload()  # the login is kept
    expect(panel.locator("#fill")).to_be_visible()
    show_tab(panel, "settings")
    expect(panel.locator("#account-email")).to_have_text(email)
    panel.once("dialog", lambda dialog: dialog.accept())  # the profile is not in a folder
    with panel.expect_event("load"):  # it starts again, with nothing of this user
        panel.click("#log-out")
    expect(panel.locator("#login")).to_be_visible()
    assert panel.evaluate("async () => Object.keys(await chrome.storage.session.get())") == []
    assert "login" not in panel.evaluate("async () => Object.keys(await chrome.storage.local.get())")



def test_a_deleted_account_leads_to_the_login(browser, server_port):  # noqa: F811
    email, session = new_user()
    _, panel = open_panel(browser, browser.site)
    panel.fill("#email", email)
    panel.fill("#password", PASSWORD)
    panel.click("#log-in")
    expect(panel.locator("#login")).to_be_hidden()
    panel.evaluate("""async () => { const { login } = await chrome.storage.local.get('login');
        const s = JSON.parse(login); s.access_token = s.access_token.slice(0, -6) + 'aaaaaa';
        await chrome.storage.local.set({ login: JSON.stringify(s) }); }""")
    panel.evaluate("async () => (await import('/panel/server.js')).server('/classify', { topics: {} }).catch(() => {})")
    expect(panel.locator("#login")).to_be_visible()


def test_each_user_gets_their_own_folder_back(browser, server_port):  # noqa: F811
    first, second = new_user()[0], new_user()[0]
    _, panel = open_panel(browser, browser.site)

    def log_in(email):
        panel.fill("#email", email)
        panel.fill("#password", PASSWORD)
        panel.click("#log-in")
        expect(panel.locator("#login")).to_be_hidden()
        show_tab(panel, "profile")

    def log_out():
        show_tab(panel, "settings")
        with panel.expect_event("load"):
            panel.click("#log-out")
        expect(panel.locator("#login")).to_be_visible()

    log_in(first)
    panel.evaluate("""async () => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('My jobs', { create: true });
        window.showDirectoryPicker = async () => folder;
        await (await import('/panel/profile.js')).pickFolder(); }""")
    expect(panel.locator("#place")).to_contain_text("My jobs")
    log_out()
    expect(panel.locator("#place")).not_to_contain_text("My jobs")
    log_in(second)
    panel.wait_for_timeout(1000)
    expect(panel.locator("#place")).not_to_contain_text("My jobs")
    log_out()
    log_in(first)
    expect(panel.locator("#place")).to_contain_text("My jobs")


def test_without_a_login_the_server_refuses(server_port):
    for path in ("/resume", "/answers", "/draft", "/sections", "/general", "/learn", "/classify", "/tidy"):
        assert Client(server_port, None, "chrome-extension://x")("POST", path, {}).status_code == 401

"""The login, which the extension shares with the portal, and "I submitted this" in the real extension."""
import pytest
from extension import DRAFT, open_panel, show_tab
from playwright.sync_api import expect
from portal.conftest import PASSWORD, Client, ask, enter_login, new_user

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


def tell_server(browser, session=None):
    """Logs the browser in, as the portal does, or out of the portal."""
    address = browser.site.replace("/pages/form.html", "/session")
    options = {"headers": {"Origin": settings()["server"]["portal"]}}
    if session:
        assert browser.request.post(address, data=session, **options).ok
    else:
        assert browser.request.delete(address, **options).ok


def come_back(panel):
    """As if the user came back to the panel from another tab."""
    panel.evaluate("window.dispatchEvent(new Event('focus'))")


def log_in(browser, panel, session, email="@example.com"):
    """Logs in, and waits until the panel knows it."""
    tell_server(browser, session)
    come_back(panel)
    expect(panel.locator("#account-email")).to_contain_text(email)


def pick_folder(panel, name):
    """Chooses a folder, without the window of the browser."""
    panel.evaluate("""async (name) => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
        window.showDirectoryPicker = async () => folder;
        await (await import('/panel/profile.js')).pickFolder(); }""", name)
    expect(panel.locator("#place")).to_contain_text(name)


def test_login_fill_and_add(browser, server_port, portal):
    email, session = new_user()
    client = Client(server_port, session["access_token"])
    page, panel = open_panel(browser, browser.site)
    panel.evaluate("resume => chrome.storage.session.set({ resume })", ANYONE)
    panel.reload()
    expect(panel.locator("#fill")).to_be_enabled()
    expect(panel.locator("#login")).to_be_hidden()
    show_tab(panel, "settings")
    assert panel.locator("input[type=password]").count() == 0  # the panel never sees a password
    with browser.expect_page() as opened:
        panel.click("#log-in-account")
    website = opened.value
    website.wait_for_url(f"{portal}/login")
    enter_login(website, email, "not the password")
    expect(website.get_by_text("not right")).to_be_visible()
    come_back(panel)
    expect(panel.locator("#log-in-account")).to_be_visible()
    enter_login(website, email)
    expect(website.get_by_text("Nothing here yet")).to_be_visible()
    kept = website.evaluate("() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie])")
    assert "token" not in kept and "applyporter-access" not in kept
    come_back(panel)
    expect(panel.locator("#account-email")).to_have_text(email)
    show_tab(panel, "fill")
    expect(panel.locator("#fill")).to_be_enabled()  # the profile of before the login stays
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
    expect(panel.locator("#resume-state")).to_have_text("None yet")
    expect(panel.locator("#login")).to_be_hidden()
    assert panel.evaluate("async () => Object.keys(await chrome.storage.session.get())") == []
    website.bring_to_front()
    website.evaluate("document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))")
    website.wait_for_url("**/login")  # it is one login, so the portal is logged out too


def test_a_visitor_fills_in_a_form_and_logs_in_for_the_draft(browser):
    page, panel = open_panel(browser, browser.site)
    panel.evaluate("resume => chrome.storage.session.set({ resume })", ANYONE)
    panel.reload()
    panel.click("#fill")
    expect(panel.locator("#progress")).to_contain_text("Done", timeout=60_000)
    assert page.input_value("#email") == "test@example.com"
    assert page.input_value("#why") == ""
    question = panel.locator("#blank li", has_text="Why do you want")
    expect(question).to_contain_text("Log in to get a draft")
    expect(panel.locator("#drafts-need-login")).to_contain_text("open question")
    expect(panel.locator("#log-in-list")).to_be_visible()
    expect(panel.locator("#submitted-start")).to_be_hidden()
    question.get_by_text("Draft this").click()
    expect(panel.locator("#message")).to_contain_text("Please log in")
    expect(panel.locator("#login")).to_be_hidden()  # nothing is taken away from a visitor

    email, session = new_user()
    tell_server(browser, session)
    come_back(panel)
    expect(panel.locator("#drafts-need-login")).to_be_hidden()
    expect(panel.locator("#submitted-start")).to_be_visible()
    question.get_by_text("Draft this").click()  # the results are still there
    expect(panel.locator("#draft li[data-field]")).to_have_count(1)
    assert page.input_value("#why") == DRAFT


def test_a_refused_login_hides_the_profile_until_the_user_goes_on_without_it(browser):
    _, panel = open_panel(browser, browser.site)
    log_in(browser, panel, new_user()[1])
    panel.evaluate("resume => chrome.storage.session.set({ resume })", ANYONE)
    panel.reload()
    expect(panel.locator("#resume-state")).to_contain_text("Test Person")
    cookies = browser.cookies()
    for cookie in cookies:
        cookie["value"] = cookie["value"][:-6] + "aaaaaa"
    browser.clear_cookies()
    browser.add_cookies(cookies)
    panel.evaluate("async () => (await import('/panel/server.js')).server('/draft', { profile: { resume: {} }, fields: [] }).catch(() => {})")
    expect(panel.locator("#login")).to_be_visible()
    panel.once("dialog", lambda dialog: dialog.dismiss())
    panel.click("#go-on")
    expect(panel.locator("#login")).to_be_visible()  # nothing is removed without a yes
    panel.once("dialog", lambda dialog: dialog.accept())
    with panel.expect_event("load"):
        panel.click("#go-on")
    expect(panel.locator("#resume-state")).to_have_text("None yet")
    panel.wait_for_timeout(500)
    expect(panel.locator("#login")).to_be_hidden()


def test_a_logout_in_the_portal_keeps_the_profile_for_its_owner_only(browser):
    first, second = new_user()[1], new_user()[1]
    _, panel = open_panel(browser, browser.site)
    log_in(browser, panel, first)
    panel.evaluate("resume => chrome.storage.session.set({ resume })", ANYONE)
    panel.reload()
    expect(panel.locator("#resume-state")).to_contain_text("Test Person")
    expect(panel.locator("#left-behind")).to_be_hidden()

    tell_server(browser)
    come_back(panel)
    expect(panel.locator("#left-behind")).to_be_visible()  # it can still be exported or removed
    expect(panel.locator("#profile-view")).to_be_hidden()
    with panel.expect_download() as download:
        panel.click("#save-resume")
    assert "Test Person" in download.value.path().read_text(encoding="utf-8")
    panel.reload()
    expect(panel.locator("#left-behind")).to_be_visible()

    with panel.expect_event("load"):  # it starts again without the profile of the first user
        tell_server(browser, second)
        come_back(panel)
    expect(panel.locator("#login")).to_be_hidden()
    expect(panel.locator("#resume-state")).to_have_text("None yet")
    assert "resume" not in panel.evaluate("async () => Object.keys(await chrome.storage.session.get())")


def test_each_user_gets_their_own_folder_back(browser):
    first, second = new_user()[0], new_user()[0]
    _, panel = open_panel(browser, browser.site)

    def enter(email):
        session = ask("token?grant_type=password", {"email": email, "password": PASSWORD}).json()
        log_in(browser, panel, session, email)
        panel.wait_for_timeout(500)  # it may start again with this user's folder
        show_tab(panel, "profile")

    def log_out():
        show_tab(panel, "settings")
        with panel.expect_event("load"):
            panel.click("#log-out")
        expect(panel.locator("#login")).to_be_hidden()

    enter(first)
    pick_folder(panel, "My jobs")
    log_out()
    expect(panel.locator("#place")).not_to_contain_text("My jobs")
    enter(second)
    panel.wait_for_timeout(1000)
    expect(panel.locator("#place")).not_to_contain_text("My jobs")
    log_out()
    enter(first)
    expect(panel.locator("#place")).to_contain_text("My jobs")

    log_out()  # what a visitor uses stays open after a login, and the user's own folder is not lost
    panel.evaluate("resume => chrome.storage.session.set({ resume })", ANYONE)
    panel.reload()
    enter(first)
    expect(panel.locator("#resume-state")).to_contain_text("Test Person")
    expect(panel.locator("#notice")).to_contain_text("“My jobs” was not opened")
    panel.once("dialog", lambda dialog: dialog.accept())
    log_out()
    enter(first)
    expect(panel.locator("#place")).to_contain_text("My jobs")


def test_the_folder_of_a_visitor_stays_open_after_a_login(browser):
    _, panel = open_panel(browser, browser.site)
    pick_folder(panel, "Visitor")
    log_in(browser, panel, new_user()[1])
    panel.wait_for_timeout(500)
    expect(panel.locator("#place")).to_contain_text("Visitor")
    panel.reload()
    expect(panel.locator("#place")).to_contain_text("Visitor")
    expect(panel.locator("#notice")).to_be_hidden()


def test_without_a_login_the_server_refuses(server_port):
    for path in ("/draft", "/tailor", "/letter", "/knowledge/read", "/applications"):
        assert Client(server_port, None, "chrome-extension://x")("POST", path, {}).status_code == 401

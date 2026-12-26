"""The profile page of the portal: the resume, the facts, and the folder that it shares with the extension.
The browser's private file system stands in for a folder that the user picks. No AI is asked."""
import json
import re
from pathlib import Path

import pytest
from playwright.sync_api import expect
from portal.conftest import log_in, new_user

SHARED = Path(__file__).resolve().parents[2] / "extension/shared"
ENTRY = {"title": "Bus driver", "company": "Example Ltd", "location": None, "start_date": "2029", "end_date": None,
         "highlights": ["Drove, safely", "Kept time"]}
RESUME = {"contact": {"name": "Test Person", "email": "test@example.com", "phone": None, "location": None, "links": []},
          "summary": None, "education": [], "experience": [ENTRY, ENTRY | {"title": "Tram driver", "note": "kept"}],
          "projects": [], "skills": ["Driving"], "certifications": [], "other_sections": [], "unknown": {"kept": True}}
FOLDER = "(await navigator.storage.getDirectory()).getDirectoryHandle('My jobs', { create: true })"
PICKER = f"window.showDirectoryPicker = async () => {FOLDER};"
WRITE = f"""async ([name, text]) => {{ const w = await (await (await {FOLDER}).getFileHandle(name, {{ create: true }})).createWritable();
    await w.write(text); await w.close(); }}"""
READ = f"async (name) => (await (await (await {FOLDER}).getFileHandle(name)).getFile()).text()"
NAMES = f"async () => {{ const all = []; for await (const name of (await {FOLDER}).keys()) all.push(name); return all; }}"


def write(page, name, value):
    """Writes a file into the folder, as the extension or another program would."""
    page.evaluate(WRITE, [name, value if isinstance(value, str) else json.dumps(value)])


def read(page, name):
    """What a JSON file of the folder says. It is missing or empty until the page has finished writing it."""
    for _ in range(50):
        if text := name in page.evaluate(NAMES) and page.evaluate(READ, name):
            break
        page.wait_for_timeout(100)
    return json.loads(text)


@pytest.fixture
def me(page):
    """Someone on their empty profile page. Reading a resume gives RESUME, without asking a model."""
    email, _ = new_user()
    page.add_init_script(PICKER)
    page.context.route("**/api/resume", lambda route: route.fulfill(json={"resume": RESUME, "invented": ["1999"], "missing": []}))
    log_in(page, email)
    page.get_by_role("button", name="Account").click()
    page.get_by_role("menuitem", name="Profile").click()
    expect(page.get_by_role("heading", name="Keep your profile in a folder")).to_be_visible()
    return email


def choose_resume(page, name="cv.txt"):
    page.locator("input[type=file][accept*=pdf]").first.set_input_files({"name": name, "mimeType": "text/plain", "buffer": b"Test Person"})


def open_folder(page):
    page.get_by_role("button", name="Choose folder").click()
    expect(page.get_by_role("heading", name="Saved in “My jobs”")).to_be_visible()


def add_fact(page, topic, value):
    page.get_by_role("tab", name="Facts").click()
    page.get_by_label("New topic").fill(topic)
    page.get_by_label("New answer").fill(value)
    page.get_by_role("button", name="Add", exact=True).click()
    expect(page.get_by_label("New topic")).to_have_value("")


def test_read_and_correct_a_resume(page, me):
    choose_resume(page)
    expect(page.get_by_text("Not word for word in your resume: 1999")).to_be_visible()
    expect(page.get_by_label("Name", exact=True)).to_have_value("Test Person")
    open_folder(page)  # what was entered before is saved in it
    assert read(page, "resume.json") == RESUME
    assert page.evaluate(READ, "cv.txt") == "Test Person"
    assert read(page, "applyporter.json") == {"resume_file": "cv.txt"}

    page.get_by_role("button", name="Tram driver Example Ltd").click()
    page.get_by_label("What you did").fill("Drove trams\n\n  Trained others ")
    page.get_by_role("button", name="Move up").click()
    page.get_by_label("Phone").fill("12345")
    page.get_by_role("button", name="Add school").click()  # stays empty, so it is not saved
    page.get_by_role("button", name="Save resume").click()
    expect(page.get_by_text("Unsaved changes")).to_have_count(0)
    first = RESUME["experience"][1] | {"highlights": ["Drove trams", "Trained others"]}
    assert read(page, "resume.json") == RESUME | {"contact": RESUME["contact"] | {"phone": "12345"}, "experience": [first, ENTRY]}

    page.get_by_label("Phone").fill("9")
    page.get_by_role("link", name="Applications").click()
    page.get_by_role("button", name="Stay").click()
    page.get_by_role("button", name="Discard").click()
    expect(page.get_by_label("Phone")).to_have_value("12345")

    choose_resume(page)  # the same file again; would lose the corrections, so it asks
    question = page.get_by_role("alertdialog")
    question.get_by_role("button", name="Cancel").click()
    assert read(page, "resume.json")["contact"]["phone"] == "12345"
    choose_resume(page)
    question.get_by_role("button", name="Replace").click()
    expect(page.get_by_label("Phone")).to_have_value("")
    assert read(page, "resume.json") == RESUME


def test_a_resume_that_could_not_be_read(page, me):
    page.context.route("**/api/resume", lambda route: route.fulfill(status=503, json={"error": "Not available right now."}))
    choose_resume(page)
    expect(page.get_by_text("Not available right now.")).to_be_visible()
    expect(page.get_by_text("Not read yet. Choose the file again.")).to_be_visible()
    page.context.unroute("**/api/resume")
    page.context.route("**/api/resume", lambda route: route.fulfill(json={"resume": RESUME, "invented": [], "missing": []}))
    choose_resume(page)
    expect(page.get_by_label("Name", exact=True)).to_have_value("Test Person")


def test_facts(page, me):
    open_folder(page)
    add_fact(page, "Notice period", "Two weeks")
    add_fact(page, "Gender", "Woman")
    expect(page.get_by_role("switch", name="Keep Notice period private")).not_to_be_checked(timeout=20_000)  # sorted by the server, slowly the first time
    locked = page.get_by_role("switch", name="Keep Gender private")
    expect(locked).to_be_checked()
    expect(locked).to_be_disabled()

    answer = page.get_by_label("Answer to Notice period")
    answer.fill("One month")
    answer.blur()
    # the test reads without the app's lock, so the file can be replaced in that moment: then it looks again
    page.wait_for_function(f"async () => (await ({READ})('facts.json').catch(() => '')).includes('One month')")
    [fact, gender] = read(page, "facts.json")
    assert (fact["value"], fact["source"], fact["private"], gender["private"]) == ("One month", "typed", False, True)
    assert read(page, "facts.backup.json") == [fact, gender]

    page.get_by_role("button", name="Remove Notice period").click()
    expect(answer).to_have_count(0)
    page.get_by_role("button", name="Undo").click()
    expect(answer).to_have_value("One month")

    write(page, "facts.json", [fact | {"maybe_private": True, "private": True, "extra": 1}])  # by the extension
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(page.get_by_label("Answer to Gender")).to_have_count(0)
    page.get_by_role("switch", name="Keep Notice period private").click()
    page.get_by_role("button", name="Keep it private").click()
    assert read(page, "facts.json")[0]["private"] is True
    page.get_by_role("switch", name="Keep Notice period private").click()
    page.get_by_role("button", name="Let AI use it").click()
    expect(page.get_by_role("switch", name="Keep Notice period private")).not_to_be_checked()
    assert read(page, "facts.json")[0]["extra"] == 1


def test_a_damaged_file_is_set_aside(page, me):
    open_folder(page)
    add_fact(page, "Notice period", "Two weeks")
    write(page, "facts.json", '[{"topic": "Noti')
    page.reload()
    expect(page.get_by_text("could not be read, so it was kept as")).to_be_visible()
    page.get_by_role("tab", name="Facts").click()
    expect(page.get_by_label("Answer to Notice period")).to_have_value("Two weeks")
    # A page that closes while it sets the file aside leaves its copy, and the next page makes another.
    aside = [name for name in page.evaluate(NAMES) if name.startswith("facts.damaged-")]
    assert {page.evaluate(READ, name) for name in aside} == {'[{"topic": "Noti'}


def test_changes_of_another_window(page, me):
    write(page, "resume.json", RESUME)
    open_folder(page)
    expect(page.get_by_label("Phone")).to_have_value("")
    theirs = RESUME | {"contact": RESUME["contact"] | {"phone": "777"}}
    write(page, "resume.json", theirs)
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    expect(page.get_by_label("Phone")).to_have_value("777")

    page.get_by_label("Location").first.fill("Here")
    write(page, "resume.json", RESUME)
    page.evaluate("window.dispatchEvent(new Event('focus'))")  # what the user is typing stays
    page.once("dialog", lambda dialog: dialog.dismiss())
    page.get_by_role("button", name="Save resume").click()
    expect(page.get_by_role("button", name="Save resume")).to_be_enabled()
    assert read(page, "resume.json") == RESUME  # not replaced without the user's consent
    expect(page.get_by_label("Location").first).to_have_value("Here")
    page.once("dialog", lambda dialog: dialog.accept())
    page.get_by_role("button", name="Save resume").click()
    expect(page.get_by_text("Unsaved changes")).to_have_count(0)
    assert read(page, "resume.json")["contact"] == theirs["contact"] | {"location": "Here"}


@pytest.mark.parametrize("wanted", [40])
def test_two_addresses_write_at_once(page, me, wanted):
    """The portal and the extension have different addresses, so the browser's lock does not work between
    them. Two tabs without that lock show that the file lock is enough."""
    other = page.context.new_page()
    other.goto(page.url)
    for tab in (page, other):
        tab.route("**/shared/*.js", lambda route: route.fulfill(
            path=SHARED / route.request.url.rsplit("/", 1)[1], content_type="text/javascript"))
        tab.evaluate(f"""async () => {{ navigator.locks.request = (name, action) => action();
            window.facts = await import('/shared/facts.js'); (await import('/shared/files.js')).disk.folder = await {FOLDER}; }}""")
    for tab, who in ((page, "a"), (other, "b")):  # started, not waited for, so that both run together
        tab.evaluate("""([who, count]) => { window.done = Promise.all([...Array(count)].map((_, i) =>
            facts.changeFacts((list) => [...list, { topic: `${who}${i}`, value: 'x' }]))).then(() => 'ok', (e) => e.message); }""",
                     [who, wanted // 2])
    assert [tab.evaluate("window.done") for tab in (page, other)] == ["ok", "ok"]
    assert len({fact["topic"] for fact in read(page, "facts.json")}) == wanted
    assert not [name for name in page.evaluate(NAMES) if "damaged" in name]


def test_without_a_folder(page, me):
    choose_resume(page)
    expect(page.get_by_text("Not saved.")).to_be_visible()
    add_fact(page, "Notice period", "Two weeks")
    page.reload()
    expect(page.get_by_label("Answer to Notice period")).to_have_value("Two weeks")  # this tab keeps it
    page.get_by_role("button", name="Account").click()
    page.get_by_role("menuitem", name="Log out").click()
    question = page.get_by_role("alertdialog")
    question.get_by_role("button", name="Stay").click()
    with page.expect_download() as download:
        page.get_by_role("button", name="resume.json").click()
    assert json.loads(download.value.path().read_text(encoding="utf-8")) == RESUME
    with page.expect_download() as download:
        page.get_by_role("button", name="facts.json").click()
    saved = download.value.path().read_bytes()
    expect(page.get_by_text("You exported everything.")).to_be_visible()

    page.get_by_role("button", name="Account").click()
    page.get_by_role("menuitem", name="Log out").click()  # nothing would be lost, so it does not ask
    page.wait_for_url("**/login")
    assert page.evaluate("Object.keys(sessionStorage)") == []
    log_in(page, me)
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    page.goto("/profile?show=facts")
    expect(page.get_by_text("No facts yet.")).to_be_visible()
    page.locator("input[type=file][accept='.json']").set_input_files({"name": "facts.json", "mimeType": "application/json", "buffer": saved})
    expect(page.get_by_label("Answer to Notice period")).to_have_value("Two weeks")


def test_log_out_asks_before_losing_the_profile(page, me):
    add_fact(page, "Notice period", "Two weeks")
    page.get_by_role("link", name="Applications").click()
    page.get_by_role("button", name="Account").click()
    page.get_by_role("menuitem", name="Log out").click()
    with page.expect_download() as download:
        page.get_by_role("button", name="Export and log out").click()
    assert "Two weeks" in download.value.path().read_text(encoding="utf-8")
    page.wait_for_url("**/login")


def test_another_user_sees_nothing(page, me):
    open_folder(page)
    add_fact(page, "Notice period", "Two weeks")
    page.context.clear_cookies()  # the login ended without a logout
    other, _ = new_user()
    log_in(page, other)
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    page.goto("/profile?show=facts")
    expect(page.get_by_role("heading", name="Keep your profile in a folder")).to_be_visible()
    expect(page.get_by_text("No facts yet.")).to_be_visible()
    log_out(page)
    log_in(page, me)
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    page.goto("/profile?show=facts")  # the first user has their folder again
    expect(page.get_by_label("Answer to Notice period")).to_have_value("Two weeks")


def log_out(page):
    page.get_by_role("button", name="Account").click()
    page.get_by_role("menuitem", name="Log out").click()
    page.wait_for_url("**/login")


def test_a_folder_is_shown_only_once_it_is_remembered(page, me):
    page.evaluate("""() => { const open = FileSystemDirectoryHandle.prototype.getFileHandle;
        FileSystemDirectoryHandle.prototype.getFileHandle = async function (...given) {
            await new Promise((done) => setTimeout(done, 200)); return open.apply(this, given); }; }""")  # a slow disk
    open_folder(page)
    page.reload()  # at once
    expect(page.get_by_role("heading", name="Saved in “My jobs”")).to_be_visible()


def test_the_folder_is_there_after_a_new_login(page, me):
    open_folder(page)
    add_fact(page, "Notice period", "Two weeks")
    log_out(page)
    assert "Two weeks" not in page.evaluate("JSON.stringify([{ ...sessionStorage }, { ...localStorage }])")
    log_in(page, me)
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    page.goto("/profile?show=facts")
    expect(page.get_by_role("heading", name="Saved in “My jobs”")).to_be_visible()
    expect(page.get_by_label("Answer to Notice period")).to_have_value("Two weeks")


def test_tidy_up(page, me):
    facts = [{"id": f"f{n}", "topic": f"Topic number {n}", "value": f"{n}", "private": False} for n in range(150)]
    write(page, "facts.json", facts)
    page.context.route("**/api/tidy", lambda route: route.fulfill(json={"similar": [["f1", "f2"]], "unused": ["f3"], "numbers": {}}))
    open_folder(page)
    page.get_by_role("tab", name="Facts").click()
    page.get_by_role("button", name="Tidy up").click()
    box = page.get_by_role("region", name="Tidy up")
    box.get_by_role("button", name="Keep only this").first.click()
    box.get_by_role("button", name="Remove", exact=True).click()
    expect(page.get_by_role("tab", name=re.compile("Facts 148"))).to_be_visible()
    expect(box.get_by_text("Nothing to tidy up.")).to_be_visible()
    page.get_by_role("button", name="Undo").first.click()
    expect(page.get_by_role("tab", name=re.compile("Facts 149"))).to_be_visible()
    page.get_by_role("searchbox").fill("number 77")
    expect(page.get_by_role("list", name="Facts").get_by_role("listitem")).to_have_count(1)

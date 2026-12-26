"""The real extension in Chromium, filling dev/pages/form.html with a scripted model."""
import json
import re
import shutil
import threading

import pytest
from conftest import ROOT, TEST_FACTS
from playwright.sync_api import expect, sync_playwright

import server
from backend.ai import model
from backend.ai.replies import AnswersAndDrafts, Draft, Drafts
from backend.filling import answers
from backend.language import similar
from backend.settings import settings

DRAFT = "I can work in Testland, where Example Ltd plans bus routes."


def scripted_model(task, text, answer_type, *_, shared=(), **__):
    """Stands in for the model. The real checks and server still run."""
    if answer_type is Drafts:
        return Drafts(drafts=[Draft(id="1", text=f"{DRAFT} [F1]")], names=["Example Ltd"])
    contact = {}
    for line in "\n".join(shared).splitlines():
        key, _, rest = line.partition(" ")
        name, _, value = rest.partition(": ")
        contact.setdefault(name, (key, value))
    known = {
        "First name": (contact["name"][0], contact["name"][1].split()[0]),
        "Website or online profile": ("F4", "https://invented.example"),  # must be refused
        "Earliest start date": ("F2", "2031-03-02"),
        "Work authorization in Testland": ("F1", "Yes"),
        "Languages you work in": ("F3", "Testish", "Mocklandic"),
        "Willing to relocate?": ("F4", "No"),
        "Which days can you work?": ("F5", "Monday", "Tuesday"),
        "Can you work in the office?": ("F6", "Yes"),
        "Notice period": ("F7", "Two weeks"),
        "Preferred shift": ("F7", "Two weeks"),  # an option of another question's menu
        "City you live in": ("F8", "Sampleville, Testland"),
        "Name of your permit": ("F9", "Test Permit"),
        "Gender": ("R1", "Other"),
        "I certify that everything here is true": ("F1", "I certify that everything here is true"),
    }
    reply = AnswersAndDrafts(opinion=[], work_permission=[], demographic=[], consent=[], extra=[], answers=[],
                                drafts=[], names=[])
    for item in map(json.loads, text.partition("FIELDS\n")[2].splitlines()):
        question, number = item["question"], item["id"]
        if question == "Preferred shift":
            assert item["options"] == ["Day", "Night"]
        if question == "Gender":
            reply.demographic.append(int(number))
        elif question == "I certify that everything here is true":
            reply.consent.append(int(number))
        elif question == "Why do you want to work at Example Ltd?":
            reply.opinion.append(int(number))
            reply.drafts.append(Draft(id=number, text=f"{DRAFT} [F1]"))
        line, *values = known.get(question, ("", ))
        reply.answers += [f"{number}|{line}|{value}" for value in values]
    return reply


@pytest.fixture
def browser(monkeypatch, tmp_path, request, server_port):
    """Chromium with the extension, which uses the server of the tests."""
    if "panels" in request.fixturenames:  # these tests are about the file only
        monkeypatch.setattr(similar, "_missing", True)
    else:
        similar.load()  # so that no test waits for it
    monkeypatch.setattr(model, "chat", scripted_model)
    # A copy of the extension with the address of this server. Playwright cannot click the toolbar
    # icon, which gives access to the tab, but the test pages come from the same address.
    copy = tmp_path / "extension"
    shutil.copytree(ROOT / "extension", copy)
    for name in ("config.js", "manifest.json"):
        text = (copy / name).read_text()
        assert "localhost:8000" in text
        (copy / name).write_text(text.replace("localhost:8000", f"localhost:{server_port}"))
    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            tmp_path / "chrome", channel="chromium", headless=True,
            args=[f"--disable-extensions-except={copy}", f"--load-extension={copy}"])
        context.site = f"http://localhost:{server_port}/pages/form.html"
        yield context
        context.close()


def show_tab(panel, name):
    """Opens the tab Fill, Profile or Settings."""
    panel.click(f"#tab-{name}")


# The browser's private file system stands in for the folder picker's window.
USE_FOLDER = """async () => {
    const root = await navigator.storage.getDirectory();
    root.requestPermission = async () => "granted";
    await (await import("/panel/profile.js")).useFolder(root);
}"""
READ = """async (name) => (await (await (await navigator.storage.getDirectory())
    .getFileHandle(name)).getFile()).text()"""
WRITE = """async ([name, text]) => {
    const writer = await (await (await navigator.storage.getDirectory())
        .getFileHandle(name, { create: true })).createWritable();
    await writer.write(text); await writer.close();
}"""
FILES = """async () => { const names = []; for await (const n of (await navigator.storage.getDirectory()).keys())
    names.push(n); return names.sort(); }"""


FACTS = "(await import('/panel/storage.js')).profile.facts"


def facts_of(panel):
    """The facts that the panel works with."""
    return panel.evaluate(f"async () => {FACTS}")


CHANGE = "(await import('/panel/facts.js')).changeFacts"


def saved_facts(panel):
    return {f["topic"]: f["value"] for f in json.loads(panel.evaluate(READ, "facts.json"))}


def private_facts(panel):
    return {f["topic"] for f in json.loads(panel.evaluate(READ, "facts.json")) if f["private"]}


def open_panel(context, url):
    page = context.new_page()
    page.goto(url)
    worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
    tab = worker.evaluate("url => chrome.tabs.query({}).then(t => t.find(x => x.url === url).id)", url)
    panel = context.new_page()
    panel.goto(f"chrome-extension://{worker.url.split('/')[2]}/panel/panel.html?tab={tab}")
    expect(panel.locator("#place")).not_to_be_empty()  # the saved profile has been loaded
    return page, panel


def test_fill(browser, resume, tmp_path):
    page, panel = open_panel(browser, browser.site)
    expect(panel.locator("#fill")).to_be_disabled()
    facts_file = tmp_path / "facts.json"
    facts_file.write_text(json.dumps(TEST_FACTS))
    panel.set_input_files("#import-resume", ROOT / "resume.json")
    panel.set_input_files("#import-facts", facts_file)
    expect(panel.locator(".fact")).to_have_count(len(TEST_FACTS))
    panel.set_input_files("#resume-file", ROOT / "Resume.pdf")
    expect(panel.locator("#resume-state")).to_contain_text("Resume.pdf")
    assert page.evaluate("touched") == 0 and page.evaluate("typeof applyPorter") == "undefined"

    show_tab(panel, "fill")
    panel.click("#fill")
    expect(panel.locator("#progress")).to_contain_text("Done", timeout=60000)
    assert not panel.locator("#message").is_visible()

    value = page.input_value
    assert value("#first") == resume["contact"]["name"].split()[0]
    assert value("#email") == resume["contact"]["email"]
    assert value("#phone") == resume["contact"]["phone"]
    assert value("#date") == "2031-03-02"
    assert value("#select") == "y"
    assert value("#late") == "Test Permit"
    assert page.evaluate("[...multi.selectedOptions].map(o => o.text)") == ["Testish", "Mocklandic"]
    assert page.evaluate("document.querySelector('[name=move]:checked').value") == "2"
    assert page.evaluate("[c1, c2, c3].map(c => c.checked)") == [True, True, False]
    assert page.evaluate("[...yesno.children].map(b => b.ariaPressed)") == ["true", "false"]
    assert page.locator(".shown").all_inner_texts() == ["Two weeks", "", "Sampleville, Testland"]
    assert page.evaluate("resume.files[0].size") == (ROOT / "Resume.pdf").stat().st_size
    assert value("#kept") == "Typed by the user"
    for untouched in ("#url", "#number", "#unknown", "#gender", "#trap", "#other"):
        assert value(untouched) == "", untouched
    assert not page.is_checked("#consent")
    assert page.evaluate("submissions") == 0

    # The draft stays marked until the user edits it.
    assert value("#why") == DRAFT
    assert "solid" in page.evaluate("why.style.outline")
    expect(panel.locator("#draft li[data-field]")).to_have_count(1)
    page.locator("#why").press_sequentially("!")
    expect(panel.locator("#draft li[data-field]")).to_have_count(0)
    assert page.evaluate("why.style.outline") == ""

    # The user can still submit.
    page.click("#submit")
    assert page.evaluate("submissions") == 1


def test_resume_and_facts_are_separate_files(browser, resume, tmp_path):
    _, panel = open_panel(browser, browser.site)
    panel.set_input_files("#import-resume", ROOT / "resume.json")
    show_tab(panel, "profile")
    panel.click("#add-fact")
    panel.fill(".topic", "Notice period")
    panel.fill(".value", "Two weeks")
    panel.press(".value", "Tab")
    panel.evaluate(USE_FOLDER)
    panel.set_input_files("#resume-file", ROOT / "Resume.pdf")
    expect(panel.locator("#resume-state")).to_contain_text("Resume.pdf")
    fact = {"topic": "Notice period", "value": "Two weeks"}
    assert json.loads(panel.evaluate(READ, "resume.json")) == resume
    [saved] = json.loads(panel.evaluate(READ, "facts.json"))
    assert {**saved, **fact} == saved and saved["id"] and saved["source"] == "typed"
    assert panel.evaluate("chrome.storage.session.get()") == {}
    panel.fill(".value", "One month")
    panel.press(".value", "Tab")
    panel.wait_for_timeout(300)
    [changed] = json.loads(panel.evaluate(READ, "facts.json"))
    assert (changed["id"], changed["value"]) == (saved["id"], "One month")
    assert panel.evaluate(READ, "facts.backup.json") == panel.evaluate(READ, "facts.json")
    assert json.loads(panel.evaluate(READ, "resume.json")) == resume
    panel.evaluate("""async () => {
        const { profile } = await import("/panel/storage.js");
        const { loadFolder, showProfile } = await import("/panel/profile.js");
        Object.assign(profile, { resume: null, facts: [], file: null });
        await loadFolder(); showProfile();
    }""")
    expect(panel.locator(".value")).to_have_value("One month")
    expect(panel.locator("#resume-state")).to_contain_text("Resume.pdf")
    # Choosing a file replaces the user's corrections, so it asks first.
    asked = []
    panel.once("dialog", lambda dialog: (asked.append(dialog.message), dialog.dismiss()))
    panel.set_input_files("#resume-file", ROOT / "Resume.pdf")
    panel.wait_for_timeout(300)
    assert len(asked) == 1 and "you corrected" in asked[0]
    assert json.loads(panel.evaluate(READ, "resume.json")) == resume


def test_slow_model_is_explained_and_can_be_stopped(browser, monkeypatch):
    release = threading.Event()
    monkeypatch.setattr(model, "chat", lambda *a, **k: release.wait(30) and scripted_model(*a, **k))
    monkeypatch.setattr(server, "on_gpu", lambda: 0.06)
    _, panel = open_panel(browser, browser.site)
    panel.set_input_files("#import-resume", ROOT / "resume.json")
    expect(panel.locator("#fill")).to_be_enabled()
    show_tab(panel, "fill")
    panel.click("#fill")
    expect(panel.locator("#waiting")).to_contain_text("instead of the graphics card", timeout=15000)
    panel.click("#stop")
    expect(panel.locator("#progress")).to_contain_text("Stopped")
    expect(panel.locator("#fill")).to_be_enabled()
    release.set()


def test_costs_are_only_shown_in_dev_mode(browser, monkeypatch):
    _, panel = open_panel(browser, browser.site)
    panel.set_input_files("#import-resume", ROOT / "resume.json")
    for mode in ("dev", "prod"):
        monkeypatch.setitem(settings()["app"], "mode", mode)
        panel.reload()
        expect(panel.locator("#provider")).to_contain_text("sent to OpenAI")  # in both modes
        expect(panel.locator("#privacy")).to_contain_text("up to 30 days")
        show_tab(panel, "fill")
        panel.click("#fill")
        expect(panel.locator("#progress")).to_contain_text("Done", timeout=60000)
        text = panel.locator("body").text_content().lower()  # also what is folded away
        assert ("gpt-6-luna" in text) == (mode == "dev")
        assert panel.locator("#developer").is_visible() == (mode == "dev")
        if mode == "prod":
            assert not re.search(r"\d cents|\d tokens|cost limit", text)
        # What the page has used is counted in both modes, so that the limit holds.
        assert panel.evaluate("async () => (await import('/panel/costs.js')).use.questions") > 0


def test_websites_cannot_use_the_server(browser):
    page = browser.new_page()
    page.goto(browser.site)
    status = page.request.post(browser.site.replace("pages/form.html", "answers"), data={}, headers={"Origin": "https://example.com"}).status
    assert status == 403


def test_learns_what_the_user_fills_in(browser, resume, tmp_path):
    page, panel = open_panel(browser, browser.site)
    panel.evaluate(USE_FOLDER)
    panel.set_input_files("#import-resume", ROOT / "resume.json")
    page.fill("#kept", "")
    page.click("#kept")
    page.keyboard.type("before the click")  # not watched yet
    show_tab(panel, "fill")
    panel.click("#fill")
    expect(panel.locator("#progress")).to_contain_text("Done", timeout=60000)
    page.bring_to_front()
    page.wait_for_timeout(3500)
    expect(panel.locator("#learned")).to_be_hidden()  # filling is not learning
    assert facts_of(panel) == []

    # Every kind of field, with real clicks and keys.
    page.click("#unknown")
    page.keyboard.type("4")
    page.wait_for_timeout(3000)
    assert facts_of(panel) == []  # still in the field
    page.keyboard.type("4")
    page.keyboard.press("Tab")
    page.click("#radios label >> nth=1")
    page.click("#checks label >> text=Tuesday")
    page.click("#checks label >> text=Sunday")
    page.click("#yesno button >> nth=1")
    page.click("#combo")
    page.click("#combo-list li >> text=One month")
    page.focus("#gender")
    page.keyboard.type("Fem")
    page.focus("#why")
    page.keyboard.type("own story")
    page.click("#consent")
    page.evaluate("number.value = 7; number.dispatchEvent(new Event('change', { bubbles: true }))")
    expected = {"Shoe size": "44", "Willing to relocate?": "No",
                "Which days can you work?": "Tuesday, Sunday", "Can you work in the office?": "No",
                "Notice period": "One month", "Gender": "Female"}
    expect(panel.locator("#learned li")).to_have_count(len(expected) + 2, timeout=15000)
    assert saved_facts(panel) == expected
    skipped = panel.locator("#learned li", has_text="Not saved")
    expect(skipped).to_have_count(2)
    expect(skipped.locator("button")).to_have_count(1)  # only the opinion may be saved anyway
    gender = next(f for f in facts_of(panel) if f["topic"] == "Gender")
    assert (gender["private"], gender["labels"], gender["source"]) == (True, ["woman"], "learned")

    # Every saved answer has a box. Self-identification is locked, the others can be changed.
    locked = panel.locator("#learned li", has_text="Saved: Gender").locator(".private input")
    assert locked.is_checked() and locked.is_disabled()
    size = panel.locator("#learned li", has_text="Saved: Shoe size").locator(".private input")
    assert not size.is_checked()
    size.check()
    expect(panel.locator(".fact .private input:checked")).to_have_count(2)  # also in the list of facts
    assert private_facts(panel) == {"Shoe size", "Gender"}
    size.uncheck()
    expect(panel.locator(".fact .private input:checked")).to_have_count(1)
    assert private_facts(panel) == {"Gender"}

    # A correction updates the fact, Undo brings the old answer back.
    page.fill("#unknown", "")
    page.click("#unknown")
    page.keyboard.type("45")
    page.keyboard.press("Tab")
    expect(panel.locator("#learned li", has_text="Updated: Shoe size: 45")).to_have_count(1, timeout=10000)
    assert saved_facts(panel)["Shoe size"] == "45"
    panel.locator("#learned li", has_text="Updated").get_by_text("Undo").click()
    expect(panel.locator("#learned li", has_text="Updated")).to_have_count(0)
    assert saved_facts(panel) == expected

    # Submitting saves at once what was just typed.
    page.click("#url")
    page.keyboard.type("https://site.example")
    page.click("#submit")
    expect(panel.locator("#learned li", has_text="https://site.example")).to_have_count(1, timeout=2000)

    # The next form gets the learned answers.
    show_tab(panel, "settings")
    panel.uncheck("#learn")
    show_tab(panel, "fill")
    page.reload()
    panel.click("#fill")
    expect(panel.locator("#progress")).to_contain_text("Done", timeout=60000)
    assert page.input_value("#unknown") == "44" and page.input_value("#gender") == "Female"
    assert page.evaluate("[c1, c2, c3].map(c => c.checked)") == [False, True, True]
    assert page.locator(".shown").first.inner_text() == "One month"
    page.fill("#unknown", "")
    page.click("#unknown")
    page.keyboard.type("50")
    page.keyboard.press("Tab")
    page.wait_for_timeout(3500)
    assert saved_facts(panel)["Shoe size"] == "44"  # learning is switched off
    used = {f["topic"] for f in facts_of(panel) if f.get("last_used")}
    assert used == set(expected) | {"Website or online profile"}


def test_private_box_of_typed_facts(browser):
    page, panel = open_panel(browser, browser.site)
    panel.evaluate(USE_FOLDER)
    answers = []  # to the question whether AI may use a fact
    panel.on("dialog", lambda d: d.accept() if answers.pop() else d.dismiss())

    def add(topic, tick=False):
        panel.click("#add-fact")
        row = panel.locator(".fact").last
        row.locator(".topic").fill(topic)
        if tick:
            row.locator(".private input").check()
        row.locator(".value").fill("x")
        row.locator(".value").press("Tab")
        for _ in range(50):  # until the server has checked it
            if any(f["topic"] == topic and "kind" in f for f in facts_of(panel)):
                break
            panel.wait_for_timeout(100)
        panel.wait_for_timeout(200)
        return panel.locator(".fact").last.locator(".private input")

    def saved(topic):
        return next(f for f in json.loads(panel.evaluate(READ, "facts.json")) if f["topic"] == topic)
    assert not add("Notice period").is_checked() and saved("Notice period")["private"] is False
    gender = add("Gender")
    assert gender.is_checked() and gender.is_disabled() and saved("Gender")["kind"] == "gender"
    ticked = add("Pronouns", tick=True)  # ticked at once, and still recognized
    assert ticked.is_disabled() and saved("Pronouns")["kind"] == "pronouns"
    unclear = add("Zorb size")
    assert unclear.is_checked() and unclear.is_enabled()
    unclear.uncheck()
    panel.wait_for_timeout(300)
    assert saved("Zorb size")["private"] is False
    mine = add("Expected salary", tick=True)  # the user's choice beats the list of topics
    assert mine.is_checked() and saved("Expected salary")["private"] is True

    # What only resembles self-identification can be unticked after a question.
    faith = add("What faith do you follow?")
    assert faith.is_checked() and faith.is_enabled()
    answers.append(False)
    faith.click()
    panel.wait_for_timeout(300)
    assert faith.is_checked() and saved("What faith do you follow?")["private"] is True
    answers.append(True)
    faith.click()
    panel.wait_for_timeout(300)
    assert not faith.is_checked() and saved("What faith do you follow?")["private"] is False

    # A new name or answer does not make a private fact public. Loading the folder keeps the choices.
    row = panel.locator(".fact", has=mine)
    index = [f["topic"] for f in facts_of(panel)].index("Expected salary")
    row = panel.locator(".fact").nth(index)
    row.locator(".topic").fill("Notice period in days")
    row.locator(".topic").press("Tab")
    panel.wait_for_timeout(700)
    assert saved("Notice period in days")["private"] is True
    before = private_facts(panel)
    panel.evaluate("""async () => {
        const { loadFolder, showProfile } = await import("/panel/profile.js");
        (await import("/panel/storage.js")).profile.facts = [];
        await loadFolder(); showProfile();
    }""")
    assert private_facts(panel) == before == {"Gender", "Pronouns", "Notice period in days"}

    # Another panel follows.
    other = browser.new_page()
    other.goto(panel.url)
    other.evaluate(USE_FOLDER)
    panel.locator(".fact .private input").first.check()
    expect(other.locator(".fact .private input:checked")).to_have_count(4)


def answer_by_hand(panel, *observations):
    """As if the user had filled in fields that appeared after the form was filled in."""
    panel.evaluate("async (list) => (await import('/panel/learning.js')).learnFrom(list)", [
        {"id": f"0:{i}", "kind": "text", "options": [], "field": None, "drafted": False, "fact": None, **o}
        for i, o in enumerate(observations)])


def test_questions_about_learned_answers(browser):
    _, panel = open_panel(browser, browser.site)
    show_tab(panel, "fill")
    panel.evaluate(USE_FOLDER)
    item = lambda text: panel.locator("#learned li", has_text=text)  # noqa: E731
    answer_by_hand(panel, {"label": "Zorb size", "values": ["44"]}, {"label": "Zorb colour", "values": ["red"]},
                   {"label": "Zorb shape", "values": ["round"]})
    expect(panel.locator("#learned li")).to_have_count(3)
    assert facts_of(panel) == []  # nothing is saved without an answer
    assert item("Zorb size").locator(".private input").is_checked()
    item("Zorb size").get_by_text("Save", exact=True).click()
    expect(item("Saved: Zorb size: 44").locator(".private input")).to_be_checked()
    item("Zorb colour").locator(".private input").uncheck()
    item("Zorb colour").get_by_text("Save", exact=True).click()
    expect(item("Saved: Zorb colour: red").locator(".private input")).not_to_be_checked()
    item("Zorb shape").get_by_text("Don't save").click()
    expect(panel.locator("#learned li")).to_have_count(2)
    assert saved_facts(panel) == {"Zorb size": "44", "Zorb colour": "red"} and private_facts(panel) == {"Zorb size"}

    # A similar question, once as the same fact and once as another one.
    answer_by_hand(panel, {"label": "What is your notice period?", "values": ["a week"], "category": "fact"})
    expect(item("Saved: Notice period: a week")).to_have_count(1)
    for label, value, button in (("How long is the notice you must give?", "a month", "Update it"),
                                 ("How many weeks of notice must you give?", "a year", "Save separately")):
        answer_by_hand(panel, {"label": label, "values": [value], "category": "fact"})
        item("Is this the same").get_by_role("button", name=button).click()
        expect(item("Is this the same")).to_have_count(0)
    facts = [f for f in facts_of(panel) if "otice" in f["topic"]]
    assert [f["value"] for f in facts] == ["a month", "a year"] and len(facts[0]["questions"]) == 2

    # Undo goes back, but not on a box that was ticked since.
    answer_by_hand(panel, {"label": "What is your notice period?", "values": ["a day"]})
    changed = item("Updated: Notice period: a day")
    changed.locator(".private input").check()
    changed.get_by_text("Undo").click()
    expect(changed).to_have_count(0)
    fact = next(f for f in facts_of(panel) if f["topic"] == "Notice period")
    assert (fact["value"], fact["private"]) == ("a month", True)


def test_learning_without_a_folder(browser):
    _, panel = open_panel(browser, browser.site)
    show_tab(panel, "fill")
    answer_by_hand(panel, {"label": "Hat size", "values": ["7"], "category": "fact"})
    saved = panel.locator("#learned li", has_text="Saved: Hat size: 7")
    expect(saved).to_have_count(1)
    saved.locator(".private input").check()
    panel.wait_for_timeout(300)
    panel.reload()
    expect(panel.locator(".fact .private input")).to_be_checked()  # kept until Chrome closes


def test_tidying_up(browser):
    _, panel = open_panel(browser, browser.site)
    panel.evaluate(USE_FOLDER)
    facts = [{"id": "a", "topic": "Do you own a vehicle?", "value": "Yes", "private": False, "questions": ["q1"]},
             {"id": "b", "topic": "Do you have your own car?", "value": "Sure", "private": True, "questions": ["q2"]},
             {"id": "c", "topic": "Hat size", "value": "7", "private": False, "source": "learned", "updated": "2020-01-01"}]
    panel.evaluate(f"async (mine) => {CHANGE}(() => mine)", facts)
    expect(panel.locator("#tidy")).to_be_hidden()  # only for long lists
    many = [{"id": f"n{i}", "topic": f"{i * 7919 % 100003}", "value": "x", "private": True, "kind": "other"} for i in range(150)]
    panel.evaluate(f"async (mine) => {CHANGE}((facts) => [...facts, ...mine])", many)
    sent = []
    panel.on("request", lambda r: sent.append(r.post_data or ""))
    panel.click("#tidy-start")
    expect(panel.locator("#tidy li")).to_have_count(2, timeout=20000)
    assert "Sure" not in "".join(sent)  # the answers are not needed for this
    before = saved_facts(panel)
    assert len(before) == 153  # nothing changes without a click
    panel.locator("#tidy li").first.get_by_text("Keep only 1").click()
    panel.locator("#tidy li").nth(1).get_by_text("Remove").click()
    expect(panel.locator("#tidy li").get_by_text("Undo")).to_have_count(2)
    [kept] = [f for f in facts_of(panel) if f["id"] in "abc"]
    assert kept["private"] is True and set(kept["questions"]) == {"q1", "q2"}  # private if either was
    for _ in range(2):
        panel.locator("#tidy li").first.get_by_text("Undo").click()
        panel.wait_for_timeout(500)
    assert saved_facts(panel) == before


@pytest.fixture
def panels(browser):
    """Two panels that use the same folder."""
    _, one = open_panel(browser, browser.site)
    two = browser.new_page()
    two.goto(one.url)
    for panel in (one, two):
        panel.on("dialog", lambda d: d.accept())
        panel.evaluate(USE_FOLDER)
    return one, two


ADD = """async ([name, count]) => {
    const { changeFacts } = await import("/panel/facts.js");
    await Promise.all([...Array(count).keys()].map((i) => changeFacts((facts) => [...facts, { topic: `${name} ${i}`, value: "x" }])));
}"""


def test_two_panels_change_the_facts(panels):
    one, two = panels
    # Two panels write at the same time.
    for panel, name in ((one, "one"), (two, "two")):
        panel.evaluate(f"(a) => {{ window.work = ({ADD})(a); }}", [name, 50])
    one.evaluate("work")
    two.evaluate("work")
    facts = saved_facts(one)
    assert len(facts) == 100
    expect(one.locator(".fact")).to_have_count(100)
    expect(two.locator(".fact")).to_have_count(100)

    # Another program changes the file between reading and writing.
    one.evaluate("""async () => {
        const { disk, toText } = await import("/panel/storage.js");
        const { changeFacts } = await import("/panel/facts.js");
        const original = disk.read;
        let once = true;
        disk.read = async (name) => {
            const file = await original(name);
            if (!once || name !== "facts.json") return file;
            once = false;
            const text = await file.text();
            await disk.write(name, toText([...JSON.parse(text), { topic: "by hand", value: "kept", note: 1 }]));
            return new File([text], name);
        };
        await changeFacts((facts) => [...facts, { topic: "after", value: "x" }]);
        disk.read = original;
    }""")
    facts = saved_facts(one)
    assert len(facts) == 102 and facts["by hand"] == "kept"
    assert next(f for f in facts_of(one) if f["topic"] == "by hand")["note"] == 1

    # Hundreds of random changes from both panels leave a valid file.
    for panel in (one, two):
        panel.evaluate("""() => { window.work = (async () => {
            const { changeFacts } = await import("/panel/facts.js");
            const kept = new Map();
            for (let i = 0; i < 120; i++) {
                const id = crypto.randomUUID(), own = [...kept.keys()], pick = own[Math.floor(Math.random() * own.length)];
                const what = Math.random();
                if (what < .5 || !pick) {
                    kept.set(id, `${i} é漢"\\\\`);
                    await changeFacts((f) => [...f, { id, topic: id, value: kept.get(id) }]);
                } else if (what < .8) {
                    kept.set(pick, `changed ${i}`);
                    await changeFacts((f) => f.map((x) => x.id === pick ? { ...x, value: kept.get(pick) } : x));
                } else {
                    kept.delete(pick);
                    await changeFacts((f) => f.filter((x) => x.id !== pick));
                }
            }
            return Object.fromEntries(kept);
        })(); }""")
    expected = {**facts, **one.evaluate("work"), **two.evaluate("work")}
    assert saved_facts(one) == expected
    assert one.evaluate(READ, "facts.backup.json") == one.evaluate(READ, "facts.json")


def test_a_damaged_facts_file_is_repaired(panels):
    one, two = panels
    one.evaluate(ADD, ["fact", 20])
    facts = saved_facts(one)

    # Writing fails halfway.
    before = one.evaluate(READ, "facts.json")
    error = one.evaluate("""async () => {
        const { disk } = await import("/panel/storage.js");
        const { changeFacts } = await import("/panel/facts.js");
        const original = disk.write;
        disk.write = async (name, text) => {
            const writer = await (await disk.folder.getFileHandle(name)).createWritable();
            await writer.write(text.slice(0, 50));
            await writer.abort();
            throw new Error("crash");
        };
        try { await changeFacts((facts) => facts.slice(1)); } catch (err) { return err.message; }
        finally { disk.write = original; }
    }""")
    assert error == "crash" and one.evaluate(READ, "facts.json") == before
    assert len(facts_of(one)) == 20

    # Damaged files are set aside and the backup is used.
    for n, damaged in enumerate(["", before[:500], '{"topic": 1}', '[{"topic": "x"}]', "null"], 1):
        one.evaluate(WRITE, ["facts.json", damaged])
        one.evaluate(f"async () => {CHANGE}((facts) => facts)")
        expect(one.locator("#notice")).to_contain_text("restored from the backup")
        assert saved_facts(one) == facts
        aside = [f for f in one.evaluate(FILES) if f.startswith("facts.damaged")]
        assert len(aside) == n and one.evaluate(READ, aside[-1]) == damaged

    # A missing file is offered from the backup.
    one.evaluate("async () => (await navigator.storage.getDirectory()).removeEntry('facts.json')")
    two.reload()
    two.evaluate(USE_FOLDER)
    assert saved_facts(two) == facts


def test_facts_can_be_added_and_removed_in_the_panel(browser):
    _, panel = open_panel(browser, browser.site)
    for topic in ("A", "B"):
        panel.click("#add-fact")
        panel.locator(".topic").last.fill(topic)
        panel.keyboard.press("Tab")
        panel.keyboard.type(f"value {topic}")
        panel.keyboard.press("Tab")
        expect(panel.locator("#profile-state")).to_be_visible()
        panel.wait_for_timeout(300)
        assert facts_of(panel)[-1]["topic"] == topic
    expect(panel.locator(".fact")).to_have_count(2)
    panel.locator(".remove").first.click()
    expect(panel.locator(".fact")).to_have_count(1)
    panel.reload()
    expect(panel.locator(".value")).to_have_value("value B")

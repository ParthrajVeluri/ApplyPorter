"""Applications with several pages, and forms with blocks to add, in the real extension."""
import json
import re

import pytest
from conftest import ROOT
from playwright.sync_api import expect
from test_extension import READ, USE_FOLDER, browser, facts_of, open_panel, show_tab  # noqa: F401  (browser is a fixture)

from backend.ai import model
from backend.ai.costs import LimitReached
from backend.ai.replies import AnswersAndDrafts, Draft, Drafts
from backend.filling import answers


RESUME = {
    "contact": {"name": "Alex Sample", "email": "alex@mail.example", "phone": "555 0100",
                "location": "Sampleville, Canada", "links": ["https://alex.example", "https://codeplace.example/alex"]},
    "summary": None,
    "education": [{"institution": "Testland University", "degree": "Bachelor of Science", "field": "Biology", "location": None,
                   "start_date": "2012", "end_date": "June 2015", "gpa": "3.7/4.0", "courses": [], "honors": [], "details": []}],
    "experience": [
        {"title": "Shift supervisor", "company": "Green Bakery", "location": "Sampleville", "start_date": "Mar 2019",
         "end_date": "Present", "highlights": ["Trained 12 new employees", "Planned weekly shifts"]},
        {"title": "Lab assistant", "company": "River Water Institute", "location": None, "start_date": "09/2015",
         "end_date": "2018", "highlights": ["Tested water samples"]}],
    "projects": [], "skills": ["Python", "Excel", "Underwater basket weaving"], "certifications": [], "other_sections": [],
}
FACTS = [
    {"topic": "Authorized to work in Testland", "value": "Yes", "private": False},
    {"topic": "Name of your permit", "value": "Test Permit", "private": False},
    {"topic": "Gender", "value": "Female", "private": True, "kind": "gender", "labels": ["woman"]},
    {"topic": "Disability", "value": "No", "private": True, "kind": "disability", "labels": ["no"]},
    {"topic": "Secret hobby", "value": "Zorbing", "private": True},
]
WHY = [("I plan shifts for a whole bakery team every week.", "R"), ("I raised sales by 40 percent.", "R"),
       ("At Example Ltd I would plan with the same care.", "-")]
PROJECT = [("I am most proud of how I trained 12 new employees.", "R"), ("I also plan their shifts every week.", "R")]


@pytest.fixture
def asked(monkeypatch, browser):  # noqa: F811
    """What the scripted model was asked. It answers like the real one."""
    calls = []

    def chat(task, text, answer_type, *_, shared=(), **__):
        calls.append((answer_type, text, "\n".join(shared)))
        def write(parts):
            line = next(x for x in "\n".join(shared).splitlines() if "Planned weekly" in x).split()[0]
            return " ".join(f"{s} [{line if r == 'R' else '-'}]" for s, r in parts)
        fields = [json.loads(x) for x in text.splitlines() if x.startswith('{"id"')]
        drafts = [Draft(id=f["id"], text=write(WHY if "Example Ltd" in f["question"] else PROJECT))
                  for f in fields if "length" in f]
        if answer_type is Drafts:
            return Drafts(drafts=drafts, names=[])
        reply = AnswersAndDrafts(opinion=[int(d.id) for d in drafts], work_permission=[], demographic=[], consent=[],
                                    extra=[], answers=[], drafts=drafts, names=[])
        for f in fields:
            if "authorized" in f["question"]:
                reply.work_permission.append(f"{f['id']}|Testland|Testland")
                reply.answers.append(f"{f['id']}|F1|Yes")
        return reply
    monkeypatch.setattr(model, "chat", chat)
    return calls


def start(context, tmp_path, address, facts=FACTS, resume=RESUME):
    page, panel = open_panel(context, context.site.replace("form.html", address))
    for name, value in (("resume", resume), ("facts", facts)):
        path = tmp_path / f"{name}.json"
        path.write_text(json.dumps(value))
        panel.set_input_files(f"#import-{name}", path)
    expect(panel.locator("#fill")).to_be_enabled()
    show_tab(panel, "fill")
    return page, panel


def fill(panel):
    panel.click("#fill")
    expect(panel.locator("#progress")).to_contain_text("Done", timeout=60000)
    assert not panel.locator("#message").is_visible(), panel.locator("#message").inner_text()


@pytest.mark.parametrize("style", ["inline", "save", "dialog", "open", "flat"])
def test_blocks_are_added_and_filled_in(browser, asked, tmp_path, style):  # noqa: F811
    page, panel = start(browser, tmp_path, f"blocks.html?style={style}")
    fill(panel)
    first, second = page.evaluate("result('jobs')")
    assert (first["company"], first["title"], first["now"]) == ("Green Bakery", "Shift supervisor", True)
    assert (first["start-month"], first["start-year"], first["end-year"]) == ("March", "2019", "")
    assert first["text"] == "• Trained 12 new employees\n• Planned weekly shifts"
    assert (second["company"], second["title"], second["now"]) == ("River Water Institute", "Lab assistant", False)
    # The resume gives no month for the end, so it stays open.
    assert [second[k] for k in ("start-month", "start-year", "end-month", "end-year")] == ["September", "2015", "", "2018"]
    [school] = page.evaluate("result('schools')")
    assert school == {"school": "Testland University", "other": "", "field": "Biology", "start-year": "2012", "end-year": "2015"}
    # Nothing else is added or pressed, and no block goes to the model.
    assert page.evaluate("result('pets').map((p) => p.pet)") == ([""] if style == "open" else [])
    assert page.evaluate("[submissions, favourites]") == [0, 0]
    assert page.input_value("#name") == "Alex Sample"
    assert all("lucky" in text and "Employer" not in text and "Position" not in text for _, text, _ in asked)
    expect(panel.locator("#blank li", has_text="Employment history 2: End date")).to_have_count(1)


def test_entries_that_are_there_already_stay(browser, asked, tmp_path):  # noqa: F811
    page, panel = start(browser, tmp_path, "blocks.html?style=filled")
    fill(panel)
    assert [j["company"] for j in page.evaluate("result('jobs')")] == ["Filled in by the site"]
    assert len(page.evaluate("result('schools')")) == 1
    expect(panel.locator("#kept li", has_text="Has entries already")).to_have_count(1)
    assert not any("Position" in text for _, text, _ in asked)


def test_a_block_that_cannot_be_saved_is_left_to_the_user(browser, asked, tmp_path):  # noqa: F811
    resume = json.loads(json.dumps(RESUME))
    resume["experience"][0]["company"] = None  # the page insists on it
    page, panel = start(browser, tmp_path, "blocks.html?style=save", resume=resume)
    fill(panel)
    assert page.evaluate("result('jobs').length") == 1 and page.evaluate("entries.jobs.length") == 0
    expect(panel.locator("#blank li", has_text="1 more in your resume were not added")).to_have_count(1)
    assert len(page.evaluate("entries.schools")) == 1


def test_a_whole_workday_application(browser, asked, tmp_path):  # noqa: F811
    page, panel = start(browser, tmp_path, "workday.html")
    panel.set_input_files("#resume-file", {"name": "alex.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4 test"})
    expect(panel.locator("#resume-state")).to_contain_text("alex.pdf")
    panel.click("#job-box summary")
    panel.click("#read-job")
    expect(panel.locator("#job")).to_contain_text("Data Coordinator")
    page.click("#apply")
    heading = page.locator("h2")
    values = lambda: page.evaluate("current()")  # noqa: E731

    def on(title):
        expect(heading).to_have_text(title)

    def go():
        page.click("[data-automation-id=bottom-navigation-next-button]")

    def choose(label, option):
        page.get_by_label(label).click()
        page.get_by_role("option", name=option, exact=True).click()

    def hunt(label, option):
        page.get_by_label(label).fill(option)
        page.keyboard.press("Enter")
        page.get_by_role("option", name=option).click()

    on("My Information")
    fill(panel)
    found = values()
    assert {k: found[k] for k in ("first", "last", "city", "email", "phone", "country")} == {
        "first": "Alex", "last": "Sample", "city": "Sampleville", "email": "alex@mail.example", "phone": "555 0100", "country": "Testland"}
    assert not any(found[k] for k in ("source", "previous", "preferred", "address", "postal", "device", "ext"))
    assert asked == []  # simple fields need no model
    expect(panel.locator("#cost")).to_contain_text("needed no AI")
    expect(panel.locator("#progress")).to_contain_text("step 1 of 7")
    go()
    on("My Information")  # what only the user knows is required
    hunt("How Did You Hear", "Friend")
    page.get_by_label("No", exact=True).check()
    choose("Phone Device Type", "Mobile")
    go()

    on("My Experience")
    fill(panel)
    found = values()
    assert found["jobs"] == [
        {"title": "Shift supervisor", "company": "Green Bakery", "location": "Sampleville", "now": True, "from": "03/2019", "to": "",
         "text": "• Trained 12 new employees\n• Planned weekly shifts"},
        {"title": "Lab assistant", "company": "River Water Institute", "location": "", "now": False, "from": "09/2015", "to": "",
         "text": "Tested water samples"}]
    assert found["schools"] == [{"school": "Testland University", "degree": "Bachelor's Degree", "field": "Biology",
                                 "gpa": "3.7/4.0", "from": "2012", "to": "2015"}]
    assert found["skills"] == ["Python", "Excel"] and found["resume"] == "alex.pdf" and found["languages"] == []
    assert [s["url"] for s in found["sites"]] == RESUME["contact"]["links"]
    assert asked == []
    expect(panel.locator("#blank li", has_text="Underwater basket weaving")).to_have_count(1)
    expect(panel.locator("#blank li", has_text="Work Experience 1: To")).to_have_count(0)  # it went away
    # Dates are only stored once they are complete, except one of which the resume gives just the year.
    assert page.evaluate("halfDates.filter((d) => !d.startsWith('To: /'))") == []
    page.get_by_role("group", name="Work Experience 2").get_by_role("group", name="To").get_by_label("Month").click()
    page.keyboard.type("052018", delay=60)  # it goes on to the year by itself
    go()

    on("Application Questions 1 of 2")
    fill(panel)
    assert values() == {"allowed": "Yes", "permit": "Test Permit", "sponsor": "", "notice": "", "salary": ""}
    assert len(asked) == 1  # the question that appeared was answered by a fact
    choose("sponsorship", "No")
    go()

    on("Application Questions 2 of 2")
    fill(panel)
    found = values()
    assert found["why"] == " ".join(s for s, _ in WHY) and found["project"] == " ".join(s for s, _ in PROJECT)
    assert found["ai"] == "" and len(asked) == 2
    assert "Explain the results to planners" in asked[1][1]  # the job page that was read before
    go()

    on("Voluntary Disclosures")
    fill(panel)
    assert values() == {"gender": "Female", "race": "I do not wish to answer", "veteran": "", "terms": False}
    expect(panel.locator("#filled li", has_text="Ethnicity")).to_contain_text("No saved answer, so")
    expect(panel.locator("#blank li", has_text="Veteran Status")).to_have_count(1)
    page.get_by_label("Yes, I have read").check()
    go()

    on("Self Identify")
    fill(panel)
    assert values() == {"name": "", "date": "", "disability": "No, I do not have a disability and have not had one in the past"}
    page.get_by_label("Name").fill("Alex Sample")
    page.get_by_label("Month").click()
    page.keyboard.type("01022030", delay=60)
    go()

    on("Review")
    assert len(asked) == 2 and not any(word in f"{text}{shared}" for _, text, shared in asked for word in ("Female", "Zorbing", "disab"))
    assert page.evaluate("[pressed.submit, untrusted.length, Object.keys(saved).length]") == [0, 0, 6]


def test_doubtful_sentences_are_shown_and_can_be_settled(browser, asked, tmp_path):  # noqa: F811
    page, panel = start(browser, tmp_path, "form.html")
    panel.evaluate(USE_FOLDER)
    fill(panel)
    text = " ".join(s for s, _ in WHY)
    assert page.input_value("#why") == text  # nothing was removed
    item = panel.locator("#draft li[data-field]")
    expect(item.locator("mark")).to_have_text(WHY[1][0])
    expect(item.locator(".warning")).to_contain_text("“40” is not in your resume or facts")
    expect(panel.locator("#warnings")).to_contain_text("1 sentence")
    assert "rgb(217, 72, 15)" in page.evaluate("why.style.outline")
    item.locator("summary").click()
    expect(item.locator("details li").first).to_contain_text("Resume: ")

    # Another change keeps the warning, and correcting the sentence removes it.
    page.locator("#why").press("End")
    page.keyboard.type(" Yes.")
    page.wait_for_timeout(1200)
    expect(item.locator("mark")).to_have_count(1)
    page.fill("#why", text.replace("40", "4"))
    page.locator("#why").press_sequentially("!")
    expect(panel.locator("#draft li[data-field]")).to_have_count(0)
    expect(panel.locator("#warnings")).to_be_hidden()
    assert page.evaluate("why.style.outline") == ""

    # Confirming it instead offers to remember the claim.
    page.reload()
    fill(panel)
    item.get_by_text("It’s true").click()
    expect(item.locator("mark")).to_have_count(0)
    assert "rgb(36, 80, 245)" in page.evaluate("why.style.outline")
    panel.locator("#learned li", has_text="Save this as a fact").get_by_text("Save", exact=True).click()
    panel.wait_for_timeout(500)
    [fact] = [f for f in json.loads(panel.evaluate(READ, "facts.json")) if f["topic"].startswith("About me")]
    assert fact["value"] == WHY[1][0] and fact["private"] is False
    panel.evaluate("chrome.storage.session.get()")
    page.reload()
    fill(panel)
    expect(item).to_have_count(1)
    expect(item.locator("mark")).to_have_count(0)


def test_reviewed_drafts_are_used_again(browser, asked, tmp_path):  # noqa: F811
    page, panel = start(browser, tmp_path, "form.html")
    panel.evaluate(USE_FOLDER)
    question = "document.querySelector('label:has(#why)').firstChild.textContent = '{}'"
    page.evaluate(question.format("Tell us about a project you are proud of."))
    fill(panel)
    page.locator("#why").press("Control+End")
    page.keyboard.type(" I would do it again.")
    expect(panel.locator("#draft li[data-field]")).to_have_count(0)
    panel.wait_for_timeout(1000)
    [saved] = json.loads(panel.evaluate(READ, "drafts.json"))
    mine = " ".join(s for s, _ in PROJECT) + " I would do it again."
    assert saved["text"] == mine
    page.reload()
    page.evaluate(question.format("Tell us about a project you are proud of."))
    before = sum("length" in text for _, text, _ in asked)
    fill(panel)
    assert page.input_value("#why") == mine and sum("length" in text for _, text, _ in asked) == before
    expect(panel.locator("#draft li[data-field]")).to_contain_text("earlier application")


def test_a_draft_that_did_not_fit_can_be_asked_for(browser, asked, monkeypatch, tmp_path):  # noqa: F811
    scripted = model.chat

    def chat(task, text, answer_type, *a, **k):
        if answer_type is AnswersAndDrafts:
            raise LimitReached("too dear")
        return scripted(task, text, answer_type, *a, **k)
    monkeypatch.setattr(model, "chat", chat)
    page, panel = start(browser, tmp_path, "form.html")
    fill(panel)
    assert page.input_value("#why") == ""
    panel.locator("#blank li", has_text="Why do you want").get_by_text("Draft this").click()
    expect(panel.locator("#draft li[data-field]")).to_have_count(1)
    assert page.input_value("#why") == " ".join(s for s, _ in WHY)


def test_the_mock_can_be_filled_in_by_hand(browser):  # noqa: F811
    """With a mouse button that is held as long as a person does, on the fields that open a list."""
    page = browser.new_page()
    page.goto(browser.site.replace("form.html", "workday.html"))
    page.click("#apply")

    def pick(label, option):
        page.get_by_label(label).click(delay=250)
        page.get_by_role("option", name=option, exact=True).click(delay=250)
    pick("How Did You Hear", "Job board")
    page.get_by_label("No", exact=True).check()
    for label, text in (("First Name", "Alex"), ("Last Name", "Sample"), ("City", "Sampleville"),
                        ("Email Address", "alex@mail.example"), ("Phone Number", "555 0100")):
        page.get_by_label(label).fill(text)
    pick("Phone Device Type", "Mobile")
    page.click("[data-automation-id=bottom-navigation-next-button]", delay=250)
    expect(page.locator("h2")).to_have_text("My Experience")
    pick("Type to Add Skills", "Python")
    skills = page.get_by_label("Type to Add Skills")
    skills.click()
    page.keyboard.type("sql")  # and just going on, without Enter
    page.keyboard.press("Tab")
    page.wait_for_timeout(400)
    assert page.evaluate("current().skills") == ["Python", "SQL"]
    skills.click()
    page.keyboard.type("Juggling")
    page.keyboard.press("Tab")
    expect(page.get_by_text("Not on the list")).to_be_visible()
    assert skills.input_value() == "Juggling"


def test_voluntary_questions_are_declined_until_the_user_answers(browser, asked, tmp_path):  # noqa: F811
    page, panel = start(browser, tmp_path, "workday.html", facts=[])
    page.click("#apply")

    def to(step):
        page.evaluate("step => { store(); go(step); }", step)
        expect(page.locator("h2")).to_have_text(["Voluntary Disclosures", "Self Identify"][step - 4])

    def values():
        return page.evaluate("current()")
    to(4)
    fill(panel)
    assert values() == {"gender": "Decline To Self Identify", "race": "I do not wish to answer", "veteran": "", "terms": False}
    to(5)
    fill(panel)
    assert values() == {"name": "", "date": "", "disability": "I do not want to answer"}
    page.wait_for_timeout(1000)
    assert facts_of(panel) == [] and asked == []  # the default is not an answer of the user

    # What the user chooses instead is remembered, as a private fact.
    page.evaluate("saved = {}")
    to(4)
    fill(panel)
    page.get_by_label("Ethnicity").click()
    page.get_by_role("option", name="White (Testland)").click()
    page.get_by_label("Yes, I have read").focus()
    expect(panel.locator("#learned li", has_text="Ethnicity")).to_have_count(1, timeout=10000)
    [fact] = facts_of(panel)
    assert (fact["value"], fact["private"], fact["kind"]) == ("White (Testland)", True, "race")
    page.evaluate("saved = {}")
    page.evaluate("go(5)")
    page.wait_for_timeout(500)
    page.evaluate("saved = {}; go(4)")
    page.wait_for_timeout(500)
    fill(panel)
    assert values()["race"] == "White (Testland)" and values()["gender"] == "Decline To Self Identify"

    # It can be switched off, and that is remembered.
    show_tab(panel, "settings")
    panel.uncheck("#decline")
    show_tab(panel, "fill")
    page.evaluate("saved = {}; go(5)")
    page.wait_for_timeout(500)
    fill(panel)
    assert values()["disability"] == "" and asked == []
    panel.reload()
    expect(panel.locator("#decline")).not_to_be_checked()


def test_lists_that_open_slowly(browser, asked, tmp_path):  # noqa: F811
    page, panel = start(browser, tmp_path, "workday.html?menu=1000", facts=[])
    page.click("#apply")
    page.evaluate("store(); go(4)")
    expect(page.locator("h2")).to_have_text("Voluntary Disclosures")
    fill(panel)
    found = page.evaluate("current()")
    assert (found["gender"], found["race"]) == ("Decline To Self Identify", "I do not wish to answer")


@pytest.fixture
def scan_page(browser):  # noqa: F811
    """Opens a page of dev/pages/ with the scripts of the extension in it, without the panel."""
    def start(address):
        page = browser.new_page()
        page.goto(browser.site.replace("form.html", address))
        page.evaluate("() => { window.chrome ??= {}; chrome.runtime = { sendMessage: async () => {} }; }")
        folder = ROOT / "extension" / "page"
        names = re.search(r"SCRIPTS = \[(.*?)\]", (ROOT / "extension" / "panel" / "page.js").read_text())[1]
        scripts = [(folder / f"{name}.js").read_text(encoding="utf-8") for name in re.findall(r"\w+", names)]
        page.evaluate("(() => {" + "\n".join(scripts) + "})()")
        return page
    return start


def test_every_kind_of_date(scan_page):
    page = scan_page("dates.html")
    fields = {f["label"]: f for f in page.evaluate("applyPorter.scan(true)")}
    wrong = {}
    for name, f in fields.items():
        if value := {"date": "2027-02-03", "month": "2019-11"}.get(f["kind"]):
            if problem := page.evaluate("([id, value]) => applyPorter.fill(id, [value])", [f["id"], value]):
                wrong[name] = problem
    assert wrong == {"Unclear date": "The page does not say whether the day or the month comes first"}
    expected = {"native": "2027-02-03", "nativemonth": "2019-11", "us": "02/03/2027", "gb": "03/02/2027", "de": "03.02.2027",
                "fr": "03/02/2027", "iso": "2027-02-03", "words": "03 Feb 2027", "short": "11/19", "compact": "20270203",
                "example": "03.02.2027", "inlabel": "03-02-2027", "described": "11/2019", "typed": "02/03/2027", "sd": "03", "sm": "02",
                "sy": "2027", "dd": "3", "dm": "1", "dy": "2027", "segments": "2/3/2027", "cal": "2027-02-03", "btn": "2027-02-03",
                "unclear": "", "time": "", "nodate": ""}
    assert page.evaluate("found()") == expected
    # What was entered can be read again, as the user's own dates have to be learned.
    again = {f["label"]: f["value"] for f in page.evaluate("applyPorter.scan(true)")}
    assert {again[n] for n in ("American date", "British date", "German date", "Compact date", "Split date", "Segment date", "Dropdown date")} == {"2027-02-03"}
    assert again["Short date"] == again["Described date"] == "2019-11"
    assert fields["Date in label"]["kind"] == "date" and fields["Update comments"]["kind"] == "text"


def test_workday_with_blocks_that_are_open_already(browser, asked, tmp_path):  # noqa: F811
    page, panel = start(browser, tmp_path, "workday.html?open=1")
    page.click("#apply")
    page.evaluate("store(); go(1)")
    expect(page.locator("h2")).to_have_text("My Experience")
    fill(panel)
    found = page.evaluate("current()")
    assert [(j["company"], j["now"], j["from"]) for j in found["jobs"]] == [("Green Bakery", True, "03/2019"), ("River Water Institute", False, "09/2015")]
    assert [(s["school"], s["from"], s["to"]) for s in found["schools"]] == [("Testland University", "2012", "2015")]
    assert asked == []

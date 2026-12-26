"""Tailored resumes: from the job page through the portal and back into the form, and the finished files.
No AI is asked: its reply is made up."""
import json
import os
import re
import subprocess
import tempfile
from functools import cache
from pathlib import Path

import pytest
from extension import open_panel, show_tab
from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from playwright.sync_api import expect
from portal.conftest import PASSWORD, ROOT, ask, log_in, new_user
from portal.test_panel import come_back, tell_server
from portal.test_profile import FOLDER, NAMES, PICKER, RESUME, WRITE

from backend.ai import model
from backend.ai.replies import FoundEntry, JobPlan, JobTerms, Knowledge, Letter, Repaired, Written
from backend.settings import settings

DESCRIPTION = "Responsibilities. " + "Drive buses in the city and help passengers with their tickets every day. " * 6
SAVED = f"""async (name) => {{ const file = await (await (await (await {FOLDER}).getDirectoryHandle('documents')).getFileHandle(name)).getFile();
    return btoa(Array.from(new Uint8Array(await file.arrayBuffer()), (b) => String.fromCharCode(b)).join('')); }}"""
REFERENCE_TEXT = f"""async (name) => (await (await (await (await {FOLDER}).getDirectoryHandle('reference')).getFileHandle(name)).getFile()).text()"""
DOCUMENTS = NAMES.replace(FOLDER, f"(await {FOLDER}).getDirectoryHandle('documents', {{ create: true }})")


def line_of(shared, text):
    """The number of the line with this text, as the model sees it."""
    return re.search(rf"^\W*([RFK]\d+)\b.*{re.escape(text)}", "\n".join(shared), re.MULTILINE)[1]


@pytest.fixture
def ai(monkeypatch):
    """A model that reads files and tailors RESUME. Returns what it was sent, as (kind of reply, text)."""
    sent = []

    def chat(task, data, answer_type, output, *, shared=(), effort=None):
        sent.append((answer_type.__name__, "\n".join([task, data, *shared])))
        if answer_type is Knowledge:
            return Knowledge(other=[], entries=[FoundEntry(kind="project", name="Repair workshop", role=None, where=None, start_date="2028", end_date="2029",
                                                           link=None, skills=["Welding"], facts=["Repaired 30 bicycles each month"])] if "bicycles" in data else [])
        if answer_type is JobTerms:
            return JobTerms(title="Bus driver", terms=["must|task|passengers", "must|field|tickets", "nice|task|city"], conditions=["Clean driving licence"])
        if answer_type is Repaired:
            return Repaired(points=[])
        workshops = re.findall(r"^\W*(E\d+)\b.*Repair workshop", "\n".join(shared), re.MULTILINE)
        kept, safely = line_of(shared, "Kept time"), line_of(shared, "Drove, safely")
        if answer_type is JobPlan:
            return JobPlan(terms=[f"T1|follows|{kept}"], conditions=["C1|unclear"], entries=["E1|2", "E2|1", *(f"{number}|1" for number in workshops)], sections=["experience", "projects", "skills"])
        if answer_type is Written:
            workshop = [f"{number}|{line_of(shared, '30 bicycles')}|Repaired 30 bicycles each month in a workshop" for number in workshops]
            return Written(skills=["Driving: Driving"], points=[f"E1|{kept}|none|Kept time for passengers on every route", f"E1|{safely}|Drove safely", *workshop])
        assert answer_type is Letter, "a test tried to reach a real model"
        if "WHY: I like trams" in data:
            return Letter(letter="Dear team, [-]\n\nI like trams [-].\n\nKind regards [-]")
        return Letter(letter=f"Dear team, [-]\n\nI drove safely [{safely}]. I led 90 people [{safely}].\n\nKind regards [-]")
    monkeypatch.setattr(model, "chat", chat)
    return sent


def test_from_the_job_to_the_form(browser, portal, ai, monkeypatch):
    monkeypatch.setitem(settings()["server"], "login", "yes")
    email, _ = new_user()
    form, panel = open_panel(browser, browser.site)
    session = ask("token?grant_type=password", {"email": email, "password": PASSWORD}).json()
    tell_server(browser, session)
    come_back(panel)
    expect(panel.locator("#login")).to_be_hidden()
    panel.wait_for_timeout(500)
    show_tab(panel, "fill")
    expect(panel.locator("#tailor")).to_be_visible()
    panel.evaluate("""async (resume) => { const { profile } = await import('/panel/storage.js');
        Object.assign(profile, { resume, file: { name: 'own.pdf', type: 'application/pdf', data: 'JVBERg==' } });
        (await import('/panel/profile.js')).showProfile(); }""", RESUME)
    form.evaluate("""(text) => { document.body.insertAdjacentHTML('beforeend', `<p>${text}</p><label>Cover letter<input type="file" id="letter"></label>
        <label for="motivation">Cover letter</label><textarea id="motivation"></textarea>
        <script type="application/ld+json">{"@type":"JobPosting","title":"Bus driver","hiringOrganization":"Metro Lines"}<\\/script>`); }""", DESCRIPTION)

    browser.add_init_script(PICKER)
    with browser.expect_page() as opened:
        panel.click("#tailor")
    portal_page = opened.value
    expect(portal_page.get_by_text("To tailor your resume, the portal needs it")).to_be_visible()  # one login for both
    portal_page.evaluate("fetch('/api/session', { method: 'DELETE' })")
    portal_page.reload()
    portal_page.get_by_label("Email").fill(email)  # the job is still there after the login
    portal_page.get_by_label("Password").fill(PASSWORD)
    portal_page.get_by_role("button", name="Log in").click()
    expect(portal_page.get_by_text("To tailor your resume, the portal needs it")).to_be_visible()
    assert ai == []
    portal_page.evaluate(WRITE, ["resume.json", json.dumps(RESUME)])
    portal_page.evaluate(WRITE, ["reference.txt", "Repair workshop, 2028 to 2029\nRepaired 30 bicycles each month.\nGender: Secret-marker"])
    portal_page.evaluate(WRITE, ["facts.json", json.dumps([{"topic": "Religion", "value": "Private-marker", "private": True}])])
    portal_page.get_by_role("button", name="Choose folder").click()

    # The old notes became a file of the reference folder, which is not read without a click.
    expect(portal_page.get_by_text("Some of your reference files are new or changed")).to_be_visible(timeout=20_000)
    assert ai == []
    portal_page.get_by_role("button", name="Read them, then tailor").click()
    expect(portal_page.get_by_role("heading", name="Bus driver", exact=True)).to_be_visible(timeout=30_000)
    kinds = [kind for kind, _ in ai]
    assert kinds.count("Knowledge") == kinds.count("Letter") == kinds.count("JobPlan") == 1 and kinds.count("Written") == 2
    everything = "\n".join(text for _, text in ai)
    assert DESCRIPTION[:60] in everything and "30 bicycles" in everything
    assert "Secret-marker" not in everything and "Private-marker" not in everything
    expect(portal_page.get_by_label("Statement 1").first).to_have_value("Kept time for passengers on every route")
    expect(portal_page.get_by_text("it follows from them: passengers")).to_be_visible()
    expect(portal_page.get_by_text("Repaired 30 bicycles each month in a workshop")).to_be_visible()
    portal_page.get_by_text("No result yet. Do you know one?").click()
    portal_page.get_by_label("What changed, by how much").fill("98% on time")
    portal_page.get_by_role("button", name="Add to my notes").click()
    expect(portal_page.get_by_text("Added to your notes. Tailor again")).to_be_visible()
    assert "Bus driver, Example Ltd: 98% on time" in portal_page.evaluate(REFERENCE_TEXT, "notes.txt")
    portal_page.get_by_role("tab", name="Match").click()
    expect(portal_page.get_by_text("Your resume has 1 of the 3 terms")).to_be_visible()
    expect(portal_page.get_by_role("region", name="Conditions of the job")).to_contain_text("Clean driving licence")
    portal_page.get_by_role("button", name="tickets").click()
    portal_page.get_by_label("What did you do with “tickets”").fill("Sold them at Example Ltd")
    portal_page.get_by_role("button", name="Add to my notes").click()
    expect(portal_page.get_by_text("Added to your notes: tickets")).to_be_visible()
    assert "tickets: Sold them at Example Ltd" in portal_page.evaluate(REFERENCE_TEXT, "notes.txt")
    expect(portal_page.get_by_text("Your resume fits on one page, and so does the cover letter.")).to_be_visible(timeout=20_000)
    portal_page.get_by_role("tab", name="Cover letter").click()
    expect(portal_page.get_by_text("1 sentence to check")).to_be_visible()
    letter = portal_page.get_by_role("textbox", name="Cover letter")
    letter.fill(letter.input_value().replace(" I led 90 people.", ""))
    expect(portal_page.get_by_text("1 sentence to check")).to_have_count(0)
    # Only the letter is written again with the user's reason, and that can be undone.
    calls = len(ai)
    portal_page.get_by_label("Why do you want this job?").fill("I like trams")
    portal_page.get_by_role("button", name="Write the letter with this").click()
    expect(letter).to_have_value("Dear team,\n\nI like trams.\n\nKind regards", timeout=20_000)
    assert [kind for kind, _ in ai[calls:]] == ["Letter"]
    portal_page.get_by_role("button", name="Undo").click()
    expect(letter).to_have_value("Dear team,\n\nI drove safely.\n\nKind regards")
    portal_page.get_by_role("button", name="Use in the form").click()
    expect(portal_page.get_by_text("Ready. Go back to the form")).to_be_visible(timeout=20_000)

    expect(panel.locator("#tailored-names")).to_have_text("Test Person - Resume - Metro Lines.pdf, Test Person - Cover letter - Metro Lines.pdf")
    monkeypatch.setattr("backend.filling.answers.answer_with_model", lambda fields, *_: {f.id: model_blank(f) for f in fields})
    panel.click("#fill")
    expect(panel.locator("#progress")).to_contain_text("Done", timeout=60_000)
    assert form.evaluate("resume.files[0].name") == "Test Person - Resume - Metro Lines.pdf"
    assert form.evaluate("letter.files[0].name") == "Test Person - Cover letter - Metro Lines.pdf"
    assert form.evaluate("motivation.value") == "Dear team,\n\nI drove safely.\n\nKind regards"
    assert form.evaluate("submissions") == 0
    panel.click("#tailored-drop")
    expect(panel.locator("#tailored")).to_be_hidden()


def model_blank(field):
    from backend.filling.form import Answer
    return Answer(id=field.id, status="blank", reason="not in this test")


# ---------- The finished files ----------

def point(text, rank=0, **more):
    return {"text": text, "sources": ["Resume: a line"], "note": "", "follows": [], "on": True, "rank": rank, "own": False, "unsure": False} | more


def entry(number, kind, points, **more):
    return {"id": number, "kind": kind, "section": "", "title": "", "organization": "", "location": "", "start_date": "", "end_date": "", "link": "",
            "detail": "", "courses": [], "in_resume": True, "on": True, "points": points} | more


def document(name="Test Person", jobs=1, statements=2, text="Drove passengers safely through the city", letter="", **more):
    """A tailored resume as the portal keeps it."""
    experience = [entry(f"E{n}", "experience", [point(f"{text} {n}.{i}", n * statements + i) for i in range(statements)],
                        title=f"{text[:20]} {n}", organization="Example Ltd", start_date="2027", end_date="2029") for n in range(jobs)]
    school = entry("E90", "education", [], title="Diploma", organization="Example College", end_date="2026", detail="GPA 3.9/4.0", courses=["Road safety", "First aid"])
    project = entry("E91", "projects", [point("Built a timetable app", 900, on=False)], title="Timetable", on=False)
    return {"version": 2, "name": "Test", "created": "2031-01-01T00:00:00Z", "title": "Test job",
            "job": {"company": "Metro Lines", "title": "Test job", "link": "", "posting": DESCRIPTION, "letter": bool(letter), "from": "", "id": ""},
            "contact": {"name": name, "email": "test@example.com", "phone": None, "location": "Testville", "links": ["https://www.example.com/test/"]},
            "sections": ["experience", "projects", "education", "skills"], "entries": [*experience, project, school],
            "skills": [{"name": "Vehicles", "skills": [{"text": "Trams", "follows": False}, {"text": "Buses (electric, hybrid)", "follows": True}]}],
            "terms": [], "conditions": [], "letter": letter, "sentences": [], "paper": "A4"} | more


CASES = {
    # Made before all jobs stood in one section, and with an introduction.
    "older": document(jobs=2, summary=point("Driver with a clean record.")),
    "short": document(letter="Dear team,\n\nI drove buses.\n\nKind regards"),
    "full": document(jobs=4, statements=6, text="Drove passengers safely through the city and kept to the timetable in all weathers"),
    "accents": document("Zoë Łukasz Nguyễn-Brontë", jobs=2, statements=3, text="Drove for Nestlé and the Café Österreich, a résumé of naïve façades, μ and β"),
}
CASES["older"]["entries"][0]["section"] = "Additional Experience"


@pytest.fixture
def show(page):
    """Opens a tailored resume that is saved in the folder."""
    email, _ = new_user()
    page.add_init_script(PICKER)
    log_in(page, email)
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    page.goto("/profile")
    page.get_by_role("button", name="Choose folder").click()
    expect(page.get_by_role("heading", name="Saved in “My jobs”")).to_be_visible()

    def open_document(doc):
        page.evaluate(WRITE.replace(FOLDER, f"(await {FOLDER}).getDirectoryHandle('documents', {{ create: true }})"), ["Test.json", json.dumps(doc)])
        page.goto("/tailor?open=Test")
        expect(page.get_by_text(re.compile("one page"))).to_be_visible(timeout=30_000)
    return open_document


def save(page, button, folder, count=1):
    """Clicks PDF or Word, waits for that many files, and copies them out of the browser. [path]"""
    import base64
    ending = {"PDF": ".pdf", "Word": ".docx"}[button]
    page.get_by_role("button", name=button, exact=True).click()
    for _ in range(60):  # a file is empty until it is written; the notice can still be that of the last click
        found = {name: page.evaluate(SAVED, name) for name in page.evaluate(DOCUMENTS) if name.endswith(ending)}
        if len(found) == count and all(found.values()):
            break
        page.wait_for_timeout(500)
    assert len(found) == count and all(found.values()), list(found)
    expect(page.get_by_text("Saved in “My jobs/documents”.").first).to_be_visible()
    for name, content in found.items():
        (folder / name).write_bytes(base64.b64decode(content))
    return [folder / name for name in found]


@cache
def fonts():
    """Settings that let LibreOffice use the portal's own font for Calibri, as it is just as wide. Word has
    Calibri, but the computers that run these tests mostly do not."""
    place = Path(tempfile.mkdtemp())
    files = ROOT / "web/node_modules/@fontsource/carlito/files"
    for weight in (400, 700):  # the letters are spread over several files, which LibreOffice would treat as different fonts
        parts = []
        for letters in ("latin", "latin-ext", "vietnamese", "greek"):
            font = TTFont(files / f"carlito-{letters}-{weight}-normal.woff")
            font.flavor = None
            parts.append(place / f"{letters}-{weight}.part")
            font.save(parts[-1])
        Merger().merge([str(part) for part in parts]).save(place / f"carlito-{weight}.ttf")
    (place / "fonts.conf").write_text(f"""<fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><dir>{place}</dir>
        <match target="pattern"><test name="family"><string>Calibri</string></test><edit name="family" mode="assign" binding="same"><string>Carlito</string></edit></match></fontconfig>""")
    return os.environ | {"FONTCONFIG_FILE": str(place / "fonts.conf")}


def pages_and_text(path):
    if path.suffix == ".docx":
        subprocess.run(["libreoffice", f"-env:UserInstallation=file://{path.parent}/office", "--headless", "--convert-to", "pdf:writer_pdf_Export",
                        "--outdir", path.parent / "word", path], check=True, capture_output=True, timeout=60, env=fonts())
        path = path.parent / "word" / f"{path.stem}.pdf"
    info = subprocess.run(["pdfinfo", path], capture_output=True, text=True, check=True).stdout
    text = subprocess.run(["pdftotext", "-raw", path, "-"], capture_output=True, text=True, check=True).stdout
    return int(re.search(r"Pages:\s+(\d+)", info)[1]), text


def bottom_of_lines(pdf):
    """How far down the page each line ends, in points."""
    found = subprocess.run(["pdftotext", "-bbox-layout", pdf, "-"], capture_output=True, text=True, check=True).stdout
    return sorted({float(line) for line in re.findall(r'<line [^>]*yMax="([\d.]+)"', found)})


@pytest.mark.parametrize("case", CASES)
def test_files(page, show, tmp_path, case):
    doc = CASES[case]
    show(doc)
    expect(page.get_by_text("The PDF cannot show these letters")).to_have_count(0)
    count = 2 if doc["letter"] else 1
    for path in save(page, "PDF", tmp_path, count) + save(page, "Word", tmp_path, count):
        pages, text = pages_and_text(path)
        assert pages == 1, path.name
        if path.suffix == ".pdf":
            name, contact, *_ = bottom_of_lines(path)
            assert contact - name > 8, "the contact details are printed over the name"
        flat = re.sub(r"\s", "", text)
        wanted = [doc["contact"]["name"], "example.com/test"] + ([] if "Cover" in path.name else [
            "Experience", "Education", "Diploma", "Example College", "Relevant coursework: Road safety, First aid", "Vehicles: Trams, Buses (electric, hybrid)",
            doc["entries"][0]["title"], doc["entries"][0]["points"][-1]["text"]])
        assert [w for w in wanted if re.sub(r"\s", "", w) not in flat] == [], path.name
        assert "timetable app" not in text and "Summary" not in text and "clean record" not in text and "Additional" not in text
    expect(page.get_by_text("A program that read the saved file back did not find")).to_have_count(0)  # the server read both


def test_letters_without_a_font_are_named(page, show):
    show(document("Test 测 Person"))
    expect(page.get_by_text("The PDF cannot show these letters: 测.")).to_be_visible()


def test_the_page_is_filled(page, show, tmp_path):
    show(document(jobs=5, statements=12, text="Drove passengers safely through the city and kept to the timetable in all weathers, " * 2))
    expect(page.get_by_text("Your resume is longer than one page.")).to_be_visible()
    page.get_by_role("button", name="Fit it on one page").click()
    expect(page.get_by_text("Your resume fits on one page.")).to_be_visible(timeout=30_000)
    [pdf] = save(page, "PDF", tmp_path)
    pages, text = pages_and_text(pdf)
    assert pages == 1 and "0.0" in text and "4.11" not in text  # the least useful went first
    for job in range(5):  # but no job is left without a statement
        assert f"{job}.0" in text and f"{job}\n" in text
    [word] = save(page, "Word", tmp_path)
    assert pages_and_text(word)[0] == 1
    for path in (pdf, tmp_path / "word" / f"{word.stem}.pdf"):  # the margin below is 36 to 50, and one line less in Word
        assert 842 - 62 < bottom_of_lines(path)[-1] < 842 - (34 if path == pdf else 24), f"the page is not full: {path}"


def test_a_short_page_can_be_filled(page, show):
    doc = document()
    doc["entries"][0]["points"] += [point("Trained new drivers", 5, on=False), point("Planned routes", 4, on=False, unsure=True)]
    show(doc)
    page.get_by_role("button", name="Fill the page with more statements").click()
    expect(page.get_by_label("Statement 3")).to_have_value("Trained new drivers")
    expect(page.get_by_role("button", name="Fill the page with more statements")).to_have_count(0)
    expect(page.get_by_text("1 more statement, not used")).to_be_visible()  # only the user can say where it belongs


def test_edits_are_kept(page, show):
    show(document(terms=[{"text": "timetables", "must": True, "skill": False, "state": "shown", "lines": [], "sources": [], "before": False}]))
    page.get_by_label("Statement 1").fill("My own timetables")
    expect(page.get_by_role("tab", name="Match 1/1")).to_be_visible()
    page.get_by_role("button", name="Leave out").first.click()
    page.get_by_role("tab", name="Match").click()
    expect(page.get_by_role("region", name="Yours, but not used yet")).to_contain_text("timetables")
    page.get_by_role("tab", name="Resume", exact=True).click()
    page.get_by_role("region", name="Not used").get_by_role("button", name="Put back").click()
    expect(page.get_by_role("region", name="Projects")).to_be_visible()
    page.get_by_label("Skills in group 1").fill("Trams, Vans (small, large)")
    page.get_by_role("link", name="Tailored resumes").click()
    page.get_by_role("link", name=re.compile("^Test")).click()
    expect(page.get_by_text("1 more statement, not used")).to_be_visible()
    expect(page.get_by_label("Skills in group 1")).to_have_value("Trams, Vans (small, large)")
    page.get_by_text("1 more statement, not used").click()
    expect(page.get_by_label("Statement 1").first).to_have_value("My own timetables")
    page.get_by_role("button", name="Use in the form").click()  # this one was never handed over by the extension
    expect(page.get_by_text("Save the PDF and attach it yourself")).to_be_visible(timeout=20_000)


def test_older_documents_are_left_alone(page, show):
    show(document())
    page.evaluate(WRITE.replace(FOLDER, f"(await {FOLDER}).getDirectoryHandle('documents', {{ create: true }})"), ["Old.json", '{"resume": {}, "lines": []}'])
    page.goto("/tailor?open=Old")
    expect(page.get_by_text("made with an earlier version of ApplyPorter")).to_be_visible()
    assert page.evaluate("""async (name) => (await (await (await (await FOLDER).getDirectoryHandle('documents')).getFileHandle(name)).getFile()).text()"""
                         .replace("FOLDER", FOLDER), "Old.json") == '{"resume": {}, "lines": []}'


# ---------- The knowledge base ----------


def choose(page, name, text):
    """Adds a reference file."""
    page.locator("input[type=file][multiple]").set_input_files({"name": name, "mimeType": "text/plain", "buffer": text.encode()})
    expect(page.get_by_role("list", name="Reference files")).to_contain_text(name)


def test_knowledge_base(page, show, ai):
    page.goto("/profile?show=reference")
    choose(page, "work.txt", "Repair workshop\nRepaired 30 bicycles each month from 2028 to 2029.\nPassword: Secret-marker")
    choose(page, "broken.pdf", "this is not a PDF")
    expect(page.get_by_text("New, not read yet")).to_have_count(2)
    assert ai == []
    page.get_by_role("button", name="Update knowledge base").click()
    files = page.get_by_role("list", name="Reference files")
    expect(files).to_contain_text("1 entry; 1 private line was not sent", timeout=20_000)
    expect(page.get_by_text("New, not read yet")).to_have_count(0)
    assert len(ai) == 1 and "Secret-marker" not in ai[0][1]
    page.get_by_role("button", name="Repair workshop").click()
    expect(page.get_by_text("work.txt", exact=False).last).to_be_visible()
    page.get_by_label("Statement 1").last.fill("Repaired 30 old bicycles each month")
    page.get_by_label("Statement 1").last.blur()
    expect(page.get_by_label("Statement 1").last).to_have_value("Repaired 30 old bicycles each month")
    page.get_by_role("button", name="Leave it out of resumes").click()
    expect(page.get_by_role("button", name="Use it again")).to_be_visible()

    page.reload()
    expect(files).to_contain_text("1 entry")
    page.once("dialog", lambda dialog: dialog.accept())
    choose(page, "work.txt", "Repair workshop\nRepaired 30 bicycles each month from 2028 to 2029. Now changed.")
    expect(page.get_by_text("Changed since it was read")).to_be_visible()
    page.get_by_role("button", name="Update knowledge base").click()
    expect(page.get_by_text("Changed since it was read")).to_have_count(0, timeout=20_000)
    page.get_by_role("button", name="Repair workshop").click()
    expect(page.get_by_label("Statement 1").last).to_have_value("Repaired 30 old bicycles each month")  # corrections stay
    expect(page.get_by_role("button", name="Use it again")).to_be_visible()

    page.get_by_role("button", name="Remove work.txt").click()
    page.get_by_role("button", name="Delete", exact=True).click()
    expect(page.get_by_text("No longer in the folder")).to_be_visible()
    page.get_by_role("button", name="Update knowledge base").click()
    expect(page.get_by_role("region", name="Knowledge base")).to_have_count(0, timeout=20_000)


def test_knowledge_base_without_a_folder(page, ai):
    email, _ = new_user()
    page.add_init_script(PICKER)
    log_in(page, email)
    expect(page.get_by_text("Nothing here yet")).to_be_visible()
    page.goto("/profile?show=reference")
    page.get_by_role("textbox", name="Your notes").fill("My notes")
    page.get_by_role("textbox", name="Your notes").blur()
    choose(page, "work.txt", "Repair workshop\nRepaired 30 bicycles each month from 2028 to 2029.")
    page.get_by_role("button", name="Update knowledge base").click()
    expect(page.get_by_role("button", name="Repair workshop")).to_be_visible(timeout=20_000)
    page.reload()  # the file is gone now, but not what was read from it
    expect(page.get_by_role("button", name="Repair workshop")).to_be_visible()
    expect(page.get_by_role("textbox", name="Your notes")).to_have_value("My notes")
    page.get_by_role("button", name="Choose folder").click()
    expect(page.get_by_role("heading", name="Saved in “My jobs”")).to_be_visible()
    expect(page.get_by_role("button", name="Repair workshop")).to_be_visible()
    expect(page.get_by_text("No longer in the folder")).to_have_count(0)
    assert page.evaluate(REFERENCE_TEXT, "notes.txt") == "My notes"

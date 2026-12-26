"""The real extension in Chromium, with a scripted model, for the tests in browser/ and portal/."""
import fcntl
import json
import shutil
import subprocess
from pathlib import Path

import pytest
from playwright.sync_api import expect, sync_playwright

from backend.ai import model
from backend.ai.replies import AnswersAndDrafts, Draft, Drafts
from backend.language import similar

ROOT = Path(__file__).resolve().parent.parent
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


@pytest.fixture(scope="session")
def panel_build(tmp_path_factory):
    """The views of the panel, built from the code as it is now."""
    folder = tmp_path_factory.mktemp("build")
    with open(ROOT / "web/node_modules/.panel-build.lock", "w") as lock:  # Vite makes one build at a time
        fcntl.flock(lock, fcntl.LOCK_EX)
        subprocess.run(["npx", "vite", "build", "-c", "vite.extension.config.ts", "--outDir", folder, "--logLevel", "warn"],
                       cwd=ROOT / "web", check=True)
    return folder


@pytest.fixture
def browser(monkeypatch, tmp_path, request, server_port, panel_build):
    """Chromium with the extension, which uses the server of the tests."""
    if "panels" in request.fixturenames:  # these tests are about the file only
        monkeypatch.setattr(similar, "_missing", True)
    else:
        similar.load()  # so that no test waits for it
    monkeypatch.setattr(model, "chat", scripted_model)
    # A copy of the extension with the address of this server. Playwright cannot click the toolbar
    # icon, which gives access to the tab, but the test pages come from the same address.
    copy = tmp_path / "extension"
    shutil.copytree(ROOT / "extension", copy, ignore=shutil.ignore_patterns("build"))
    shutil.copytree(panel_build, copy / "build")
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

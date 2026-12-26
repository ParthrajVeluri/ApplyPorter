"""The knowledge base: reading the user's other files, and joining what they say."""
import base64
import csv
import subprocess

import pytest

import server
from backend.ai import model
from backend.ai.replies import FoundEntry, Knowledge
from backend.knowledge.join import Correction, FileEntries, join, same_entry
from backend.knowledge.private import is_private
from backend.knowledge.read_file import Entry, Statement, read_file
from backend.language import similar
from backend.settings import AppError
from backend.tailoring.sources import pool_of
from server import Profile

TABLE = [["Project", "Year", "Result", "Date of birth"], ["Depot move", "2028", "Moved 40 buses in 2 days", "Secret-marker"]]


@pytest.fixture
def finds(monkeypatch):
    """The model finds these entries. Returns what it was sent."""
    def reply(*entries, other=()):
        sent = []

        def chat(task, data, answer_type, output, *, shared=(), effort=None):
            sent.append(data)
            empty = dict(role=None, where=None, start_date=None, end_date=None, link=None, skills=[], facts=[])
            return Knowledge(entries=[FoundEntry(**empty | e) for e in entries], other=list(other))
        monkeypatch.setattr(model, "chat", chat)
        return sent
    return reply


def read(name, content):
    """What the server replies for a file."""
    return server.read_reference(server.ReferenceFile(name=name, data=base64.b64encode(content).decode(), person="Test Person"))


def office(folder, ending):
    """The table as a file of an office program."""
    source = folder / "table.csv"
    with open(source, "w", newline="") as file:
        csv.writer(file).writerows(TABLE)
    subprocess.run(["libreoffice", f"-env:UserInstallation=file://{folder}/office", "--headless", "--convert-to", ending, "--outdir", folder, source],
                   check=True, capture_output=True, timeout=60)
    return (folder / f"table.{ending}").read_bytes()


@pytest.mark.parametrize("ending", ["csv", "xlsx", "txt", "docx"])
def test_every_format(finds, tmp_path, ending):
    sent = finds({"kind": "project", "name": "Depot move", "end_date": "2028", "facts": ["Moved 40 buses in 2 days"]})
    if ending == "csv":
        content = "\n".join(",".join(row) for row in TABLE).encode()
    elif ending == "xlsx":
        content = office(tmp_path, ending)
    else:
        text = "Depot move, 2028\n\nMoved 40 buses in 2 days\n\nDate of birth: Secret-marker"
        content = text.encode() if ending == "txt" else subprocess.run(["pandoc", "-f", "markdown", "-t", "docx", "-o", "-"], input=text.encode(), capture_output=True, check=True).stdout
    found = read(f"notes.{ending}", content)
    assert "Moved 40 buses" in sent[0] and "2028" in sent[0] and "Secret-marker" not in sent[0]
    assert found["private"] == 1 and found["entries"][0]["facts"][0]["source"].startswith(f"notes.{ending}, line")
    assert found["entries"][0]["end_date"] == "2028"


def test_a_file_that_cannot_be_read(finds):
    sent = finds()
    with pytest.raises(AppError):
        read("broken.pdf", b"not a pdf")
    assert sent == []


def test_only_what_the_file_says(finds):
    finds({"kind": "job", "name": "Example Transit", "role": "Director", "start_date": "2027", "skills": ["Excel", "Hastus"],
           "facts": ["Drove 12 routes", "Drove 90 routes", "Won a national award for safety"]},
          {"kind": "job", "name": "Unknown", "facts": ["Trained new drivers"]}, {"kind": "job", "name": "Someone Else Ltd"}, other=["Speaks to groups"])
    found = read_file("a.txt", ["Example Transit 2027\nDrove 12 routes. Uses Excel.\nTrained new drivers"], "Test Person")
    [entry] = found.entries
    assert (entry.role, entry.start_date, entry.skills, [f.text for f in entry.facts]) == ("", "2027", ["Excel"], ["Drove 12 routes"])
    assert [f.text for f in found.other] == ["Trained new drivers"]  # kept, though the file does not say where


def test_other_languages_are_refused(finds):
    sent = finds()
    with pytest.raises(AppError):
        read_file("a.txt", ["Conductor de autobuses en la ciudad. Ayudé a los pasajeros con sus billetes y formé a los nuevos conductores durante tres años. " * 3], "")
    assert sent == []


@pytest.mark.parametrize("line, private", [
    ("Gender: woman", True), ("Password: abc", True), ("Date of birth: 1 May 1990", True), ("Religion: none", True), ("Social security number: 1", True),
    ("Year: 2028", False), ("Notes: moved the depot", False), ("Result: 40 buses", False), ("Trained 8 new drivers", False)])
def test_private_lines(line, private):
    similar.load()
    assert is_private(line) == private


# ---------- Joining ----------


def entry(kind="job", name="Example Transit", facts=("Drove 12 routes",), **more):
    return Entry(kind=kind, name=name, facts=[Statement(text=t, source="a") for t in facts], **more)


def test_the_same_job_in_two_files():
    old = FileEntries(name="old", changed=1, entries=[entry(role="Driver", start_date="2026", facts=["Drove 12 routes", "Cleaned vehicles"])])
    new = FileEntries(name="new", changed=2, entries=[entry(name="example transit", role="driver", start_date="2027")], other=[Statement(text="Speaks Testish")])
    [found], other = join([old, new])
    assert found.start_date == "2027" and [f.text for f in found.facts] == ["Drove 12 routes", "Cleaned vehicles"]  # the newest file wins
    assert [o.text for o in other] == ["Speaks Testish"]


def test_which_entries_are_the_same():
    now = entry(role="Driver", start_date="2022", end_date="Present")
    assert same_entry(now, entry(end_date="2025"))  # a review from a year within the job
    assert not same_entry(now, entry(end_date="2019"))
    assert not same_entry(now, entry(role="Manager"))
    assert not same_entry(entry(role="Driver", start_date="2016", end_date="2018"), entry(start_date="2020"))
    assert not same_entry(entry(kind="project"), entry(kind="education"))


def test_corrections_stay():
    files = [FileEntries(name="a", entries=[entry(facts=["Drove 12 routes", "Cleaned vehicles"])])]
    [found], _ = join(files)
    change = Correction(id=found.id, values={"role": "Tram driver"}, facts={"Drove 12 routes": "Drove 14 routes", "Cleaned vehicles": ""})
    files[0].entries[0].facts.append(Statement(text="Sold tickets"))  # the file was read again
    [again], _ = join(files, [change])
    assert again.role == "Tram driver" and [f.text for f in again.facts] == ["Drove 14 routes", "Sold tickets"]
    [hidden], _ = join(files, [change.model_copy(update={"hidden": True})])
    assert hidden.hidden


def test_what_joins_the_resume():
    resume = {"experience": [{"title": "Driver", "company": "Example Transit", "start_date": "2022", "end_date": "Present", "highlights": ["Drove 12 routes"]}]}
    files = [FileEntries(name="a", entries=[entry(end_date="2025", facts=["Trained 8 drivers"]), entry(name="Quarterly review", facts=["Met the board"])])]
    entries, _ = join(files)
    pool = pool_of(Profile(resume=resume, facts=[]), entries, [], "Drive buses")
    assert len(pool.entries) == 1  # something without a job title is no job of its own
    assert [pool.lines[key][1] for key in pool.entries[0].lines] == ["Drove 12 routes", "Trained 8 drivers"]
    assert pool.entries[0].head["end_date"] == "Present"  # the resume wins
    assert "Quarterly review: Met the board" in [text for _, text in pool.lines.values()]

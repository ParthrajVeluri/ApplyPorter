"""Simple fields and blocks that Python fills in from resume.json, without a model."""
import json

import pytest
from conftest import ROOT
from fastapi.testclient import TestClient

import server
from backend.ai import model
from backend.drafting.draft_warnings import draft_warnings, numbers_in
from backend.drafting.drafts import sentences_of
from backend.filling.form import Field, Profile
from backend.filling.known_answers import known_answer
from backend.filling.simple_fields import section_value
from backend.language import similar
from backend.language.dates import read_date
from backend.language.places import place_parts
from backend.profile.profile_lines import profile_lines

CLAIMS = json.loads((ROOT / "tests/data/claims.json").read_text(encoding="utf-8"))
JOB = {"title": "Baker", "company": "Green Bakery", "location": None, "start_date": "2019", "end_date": None, "highlights": []}


def field(label, kind="text", **more):
    return Field(id="1", label=label, kind=kind, **more)


def answer(label, resume, kind="text", keys=(), **more):
    found = known_answer(field(label, kind, **more), Profile(resume=resume), list(keys))
    return found.values if found and found.status == "fill" else None


@pytest.mark.parametrize("name, first, last", [
    ("Alex Sample", "Alex", "Sample"), ("Sample, Alex", "Alex", "Sample"), ("YAMADA Taro", "Taro", "YAMADA"),
    ("José Núñez", "José", "Núñez"), ("Madonna", None, None), ("Alex B. Sample", None, None),
    ("Ana María López García", None, None), ("", None, None), (None, None, None)])
def test_names(name, first, last):
    """A name with one, three or four parts is not split by guessing."""
    resume = {"contact": {"name": name}}
    assert answer("First name", resume) == (first and [first])
    assert answer("Apellidos", resume) == (last and [last])
    assert answer("Full name", resume) == (name and [name] or None)


@pytest.mark.parametrize("text, expected", [
    ("Mar 2019", (2019, 3, None)), ("03/2019", (2019, 3, None)), ("2019-03", (2019, 3, None)), ("2019", (2019, None, None)),
    ("marzo de 2019", (2019, 3, None)), ("März 2019", (2019, 3, None)), ("1 May 2024", (2024, 5, 1)),
    ("13/05/2024", (2024, 5, 13)), ("01.05.2024", (2024, 5, 1)), ("2024-05-01", (2024, 5, 1)),
    ("2019年3月", (2019, 3, None)), ("20190301", (2019, 3, 1)), ("Март 2019", (2019, 3, None)), ("Summer 2019", (2019, None, None)),
    ("Q1 2020", (2020, None, None)), ("03/19", (None, None, None)),
    ("01/05/2024", (2024, None, None)),  # January or May
    ("2019 - 2021", (None, None, None)), ("Present", (None, None, None)), ("", (None, None, None)), (None, (None, None, None))])
def test_dates(text, expected):
    assert read_date(text) == expected


@pytest.mark.parametrize("location, expected", [
    ("Toronto, ON", {"city": "Toronto", "region": "ON"}), ("Paris, France", {"city": "Paris", "country": "France"}),
    ("Austin, Texas, USA", {"city": "Austin", "region": "Texas", "country": "USA"}),
    ("Sampleville", {}), ("Remote, anywhere", {}), (None, {})])
def test_places(location, expected):
    assert place_parts(location) == expected


def test_the_current_job_is_only_used_if_it_is_clear():
    old = {**JOB, "company": "Old Mill", "start_date": "2010", "end_date": "2018"}
    label = "Current company"
    assert answer(label, {"experience": []}) is None
    assert answer(label, {"experience": [old]}) is None  # it has ended
    assert answer(label, {"experience": [old, JOB]}) == ["Green Bakery"]
    assert answer(label, {"experience": [JOB, {**JOB, "company": "Second Job"}]}) is None  # either could be meant
    many = [{**old, "company": f"Company {i}", "end_date": str(2010 + i)} for i in range(5)]
    assert answer("Most recent employer", {"experience": many}) == ["Company 4"]


@pytest.mark.parametrize("degree, expected", [("Bachelor of Science", "Bachelor's Degree"), ("MSc", "Master's Degree"),
                                              ("PhD", "Doctorate"), ("Some course", None)])
def test_degrees(degree, expected):
    options = ["High School Diploma", "Bachelor's Degree", "Master's Degree", "Doctorate"]
    assert answer("Degree", {"education": [{"degree": degree, "end_date": "2015"}]}, "choice", options=options) == (
        expected and [expected])


@pytest.mark.parametrize("jobs", range(6))
def test_one_block_for_each_job(jobs):
    resume = {"contact": {"name": "Alex Sample"}, "experience": [JOB] * jobs, "education": [], "skills": []}
    sections = [{"id": "a", "label": "Work Experience", "button": "Add"}, {"id": "b", "label": "Our offices", "button": "Add"}]
    found = client().post("/sections", json={"resume": resume, "sections": sections}).json()["sections"]
    assert found == [{"id": "a", "count": jobs, "label": "Work Experience"}]


def test_dates_of_a_block():
    def date(label, row, kind="month", **entry):
        f = field(label, kind, section="Work Experience", row=row)
        return section_value(f, {"experience": [{**JOB, **entry}]})
    assert date("From", 0, start_date="March 2019") == (["2019-03"], "")
    assert date("From", 0) == (["2019"], "")  # the page may have a box for the year; dates.js says what is missing
    assert date("From", 0, "date", start_date="March 2019") == (["2019-03"], "")
    assert date("From", 0, start_date=None) == ([], "Your resume gives no date")
    assert date("To", 0) == ([], "")  # it has not ended
    assert date("To (Actual or Expected)", 0, "year", end_date="May 2021") == (["2021"], "")
    for text in ("03/19", "Mar '19", "Mar 19", "2019-03"):  # a job has a year, even if it is short
        assert date("From", 0, start_date=text) == (["2019-03"], "")
    assert date("To", 0, start_date="05/98", end_date="12/99") == (["1999-12"], "")
    assert date("From", 1)[0] == []  # there is no second job


def client():
    return TestClient(server.app, base_url="http://localhost", headers={"origin": "chrome-extension://test"})


def test_numbers_of_facts_are_remembered_by_the_extension(monkeypatch):
    if not similar.load():
        pytest.skip("the language model is not set up")
    facts = [{"id": str(i), "topic": f"Question number {i} about topic {i * 7}", "value": "Yes", "private": False} for i in range(60)]
    first = client().post("/tidy", json={"facts": facts}).json()
    assert len(first["numbers"]) >= 50
    second = client().post("/tidy", json={"facts": facts, "numbers": first["numbers"]}).json()
    assert not second["numbers"]
    # They are kept rounded, so pairs that are equally close can come in another order.
    same = [{tuple(pair) for pair in found["similar"]} for found in (first, second)]
    assert len(same[0] & same[1]) >= 0.9 * len(same[0] | same[1])


def test_only_general_drafts_are_used_again():
    def general(text):
        body = {"profile": {"resume": CLAIMS["resume"]}, "question": "What are you proud of?", "text": text, "posting": CLAIMS["posting"]}
        return client().post("/general", json=body).json()["general"]
    assert general("I am proud that I trained 12 new employees in food safety.")
    assert not general("At Blue Foods I would train colleagues in food safety.")


def warned(part):
    if not similar.load():
        pytest.skip("the language model is not set up")
    lines = profile_lines(Profile(resume=CLAIMS["resume"]))
    found = []
    for truth, text, source in CLAIMS[part]:
        line = next((k for k, (_, value) in lines.items() if source and source in value), "-")
        sentences = sentences_of(f"{text} [{line}]")
        found.append((truth is True, truth, bool(draft_warnings(
            field("What would you bring to this job?", "textarea"), sentences, [], lines, CLAIMS["posting"])[0])))
    return found


@pytest.mark.parametrize("part", ["tune", "test", "unseen"])
def test_warnings_about_made_up_sentences(part):
    found = warned(part)
    true, false = [w for ok, _, w in found if ok], [w for ok, _, w in found if not ok]
    assert sum(true) <= 0.1 * len(true) and sum(false) >= 0.6 * len(false)
    assert all(w for _, kind, w in found if kind == "number") or part == "unseen"  # misses "by a third"


@pytest.mark.parametrize("text, expected", [
    ("5,000 samples", ["5000"]), ("5.000 Proben", ["5000"]), ("$2,500 (15%).", ["2500", "15"]), ("GPA 3.7/4.0", ["3.7", "4.0"]),
    ("2019-2021", ["2019", "2021"]), ("3,5 Jahre", ["3.5"])])
def test_numbers_are_read_whole(text, expected):
    assert numbers_in(text) == expected

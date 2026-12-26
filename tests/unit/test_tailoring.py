"""Tailored resumes and cover letters: what the model may see, and what of its reply is used."""
import pytest

from backend.ai import costs, model
from backend.ai.costs import LimitReached
from backend.ai.prompts import LETTER_PROMPT, TERMS_PROMPT
from backend.ai.replies import JobPlan, JobTerms, Letter, Repaired, Written
from backend.filling.answers import answer_fields
from backend.filling.form import Fact, Field, Profile
from backend.filling.known_answers import asks_for_letter
from backend.knowledge.join import Joined
from backend.knowledge.read_file import Statement
from backend.language import similar
from backend.settings import AppError
from backend.tailoring import score
from backend.tailoring.check_file import lost_values
from backend.tailoring.claims import claim_problem, Known, without_long_forms
from backend.tailoring.score import coverage, found_in, in_order, Term
from backend.tailoring.sources import pool_of
from backend.tailoring.plan import Asked, Condition
from backend.tailoring.tailor import by_date, tailor, tailor_letter
from backend.tailoring.write import length_of, split_skills
from server import Job

RESUME = {
    "contact": {"name": "Test Person", "email": "test@example.com", "phone": None, "location": None, "links": []},
    "summary": "Bus driver with a clean record.",
    "experience": [
        {"title": "Bus driver", "company": "Example Transit", "location": None, "start_date": "2027", "end_date": None,
         "highlights": ["Drove 12 routes in the city and helped passengers with tickets",
                        "Assisted the depot manager with weekly schedules", "Cleaned vehicles"]},
        {"title": "Courier", "company": "Sample Parcels", "location": None, "start_date": "2025", "end_date": "2027",
         "highlights": ["Delivered 80 parcels a day by van"]}],
    "education": [], "projects": [], "skills": ["Defensive driving", "Ticketing", "Excel"], "certifications": [], "other_sections": []}
FACTS = [Fact(topic="Languages", value="I speak Testish", private=False),
         Fact(topic="Gender", value="Woman-marker", private=True, kind="gender"),
         Fact(topic="Hobby", value="Unchecked-marker")]
ENTRIES = [
    Joined(id="a", kind="job", name="Example Transit", files=["review.docx"],
           facts=[Statement(text="Trained 8 new drivers on the night routes", source="review.docx, line 2")]),
    Joined(id="b", kind="volunteering", name="Repair workshop", role="Volunteer", start_date="2026", files=["notes.txt"],
           facts=[Statement(text="Repaired 30 bicycles each month", source="notes.txt, line 4")]),
    Joined(id="c", kind="project", name="Hidden-marker", hidden=True)]
OTHER = [Statement(text="Planned the summer timetable for 6 lines", source="notes.txt, line 9")]
JOB = Job(company="Metro Lines", title="Senior bus driver")
POSTING = "Responsibilities\nDrive buses, train new drivers, plan schedules in Hastus software. We value punctuality and city routes."
PROFILE = Profile(resume=RESUME, facts=FACTS)


def number_of(text):
    """The number of the line or entry with this text."""
    pool = pool_of(PROFILE, ENTRIES, OTHER, POSTING)
    return next(key for key, (_, line) in (pool.lines | pool.heads()).items() if text in line)


@pytest.fixture
def says(monkeypatch):
    """The model replies with these parts. Returns what it was sent."""
    def reply(terms=(), plan=(), conditions=(), entries=("E1|3", "E2|1"), points=(), skills=(), repaired=(), letter=""):
        sent = []

        def chat(task, data, answer_type, output, *, shared=(), effort=None):
            sent.append("\n".join([task, data, *shared]))
            return {JobTerms: lambda: JobTerms(title="Bus driver", terms=list(terms), conditions=[c.split("|")[0] for c in conditions]),
                    JobPlan: lambda: JobPlan(terms=list(plan), conditions=[f"C{i}|{c.split('|')[1]}" for i, c in enumerate(conditions, 1)],
                                             entries=list(entries), sections=["experience"]),
                    Written: lambda: Written(skills=list(skills), points=list(points)),
                    Repaired: lambda: Repaired(points=list(repaired)), Letter: lambda: Letter(letter=letter)}[answer_type]()
        monkeypatch.setattr(model, "chat", chat)
        return sent
    return reply


def run(letter=False):
    return tailor(PROFILE, ENTRIES, OTHER, JOB, POSTING, letter)


def entry(found, title):
    return next(e for e in found.entries if e.title == title)


def on(found, title):
    """The statements of an entry that are on the page."""
    return [p.text for p in entry(found, title).points if p.on]


def test_private_and_hidden_things_are_not_sent(says):
    sent = "\n".join(says()) or says()
    run()
    text = "\n".join(sent)
    assert "Testish" in text and "8 new drivers" in text and "30 bicycles" in text
    for marker in ("Woman-marker", "Unchecked-marker", "Hidden-marker"):
        assert marker not in text


def test_the_terms_are_read_without_the_user(says):
    sent = says()
    run()
    assert "Hastus" in sent[0] and "Example Transit" not in sent[0]


def test_new_statements_must_hold(says):
    routes, depot, cleaned, parcels = map(number_of, ("12 routes", "depot manager", "Cleaned", "80 parcels"))
    says(points=[f"E1|{routes}|Drive 12 city routes and help passengers with tickets", f"E1|{depot}|Led weekly schedules for the depot manager",
                 f"E1|{cleaned}|Cleaned vehicles with Hastus every week", f"E2|{parcels}|Delivered 95 parcels a day by van", f"E2|{routes}|Drove 12 routes in the city",
                 "E9|R1|Invented an entry of its own", "E1||Has no line at all"])
    found = run()
    # What fails becomes the user's own words, and nothing moves to another job.
    assert on(found, "Bus driver") == ["Drive 12 city routes and help passengers with tickets", "Assisted the depot manager with weekly schedules"]
    assert on(found, "Courier") == ["Delivered 80 parcels a day by van"]
    assert entry(found, "Courier").points[0].own


def test_the_knowledge_base_joins_the_resume(says):
    night, bicycles, summer = map(number_of, ("night routes", "30 bicycles", "summer timetable"))
    says(entries=["E1|2", "E2|1", "E3|1"], points=[f"E1|{night}|Train new drivers on night routes", f"E3|{bicycles}|Repaired 30 bicycles each month",
                                                   f"E1|{summer}|Planned the summer timetable for 6 lines"])
    found = run()
    assert on(found, "Bus driver") == ["Train new drivers on night routes"]
    point = next(p for p in entry(found, "Bus driver").points if "summer" in p.text)
    assert not point.on and point.unsure and "do not say that this belongs to Example Transit" in point.note  # only the user knows
    workshop = entry(found, "Volunteer")
    assert workshop.on and not workshop.in_resume and workshop.section == "" and workshop.kind == "experience"
    assert "notes.txt, line 4" in workshop.points[0].sources[0]


def test_jobs_never_disappear(says):
    says(entries=[])
    found = run()
    assert [(e.title, e.on, len(on(found, e.title))) for e in found.entries if e.kind == "experience" and e.in_resume] == [("Bus driver", True, 1), ("Courier", True, 1)]


def test_terms(says):
    routes = number_of("12 routes")
    says(terms=["must|task|train new drivers", "must|tool|Hastus", "nice|field|punctuality", "must|task|city routes", "must|task|not on the page"],
         plan=[f"T1|follows|{routes}", "T2|shown|R99", f"T3|follows|{routes}", "T4|missing|"], conditions=["5 years of experience|unmet", "Clean licence|met"],
         points=[f"E1|{routes}|Drive 12 city routes and help passengers"])
    found = run()
    states = {t.text: t.state for t in found.terms}
    assert states == {"train new drivers": "follows", "Hastus": "missing", "punctuality": "follows", "city routes": "missing"}
    assert [(c.text, c.state) for c in found.conditions] == [("5 years of experience", "unmet"), ("Clean licence", "met")]
    skills = [s for g in found.skills for s in g.skills]
    assert {(s.text, s.follows) for s in skills} == {("Defensive driving", False), ("Ticketing", False), ("Excel", False)}


def test_a_qualification_never_follows(says):
    says(terms=["must|field|driving licence", "must|field|5 depots"], plan=["T1|follows|R1", "T2|follows|R1"])
    monkey = "Drive buses. You need a driving licence and know 5 depots. " + POSTING
    found = tailor(PROFILE, [], [], JOB, monkey, False)
    assert {t.state for t in found.terms} == {"missing"}


def test_missing_terms_are_never_used(says):
    says(terms=["must|tool|Hastus"], plan=["T1|missing|"], skills=["Tools: Hastus, Excel"])
    found = run()
    assert "Hastus" not in str(found.skills)


def test_repairing(says):
    depot = number_of("depot manager")
    says(points=[f"E1|{depot}|Led weekly schedules for the depot manager"], repaired=["P1|E1|Assist the depot manager with weekly schedules"])
    assert on(run(), "Bus driver") == ["Assist the depot manager with weekly schedules"]  # it keeps the lines of the old one


def test_all_jobs_stand_together_with_the_newest_first(says):
    says(entries=["E2|3", "E1|1", "E3|1"])  # the older job fits better
    entries = ENTRIES[:1] + [Joined(id="b", kind="volunteering", name="School paper", role="Editor", start_date="2020", end_date="2021", files=["notes.txt"],
                                    facts=[Statement(text="Edited 6 articles each month", source="notes.txt, line 4")])]
    found = [e for e in tailor(PROFILE, entries, [], JOB, POSTING, False).entries if e.kind == "experience"]
    assert [(e.title, e.section) for e in found] == [("Bus driver", ""), ("Courier", ""), ("Editor (volunteer)", "")]


def test_the_letter_knows_what_matters(says):
    terms = dict(terms=["nice|task|city routes", "must|task|train new drivers", "must|tool|Hastus"], plan=["T1|shown|R1", f"T2|follows|{number_of('12 routes')}", "T3|missing|"])
    sent = says(**terms, letter="Dear team, [-]")
    before = Asked(**run(letter=True).model_dump(include={"title", "terms", "conditions"}))
    first = next(text for text in sent if text.startswith(LETTER_PROMPT))
    tailor_letter(PROFILE, ENTRIES, OTHER, JOB, POSTING, "I like trams", before)
    for text in (first, sent[-1]):
        assert "CAN SHOW: train new drivers" in text and "CAN SHOW: train new drivers; Hastus" not in text


def test_letter(says):
    routes = number_of("12 routes")
    says(letter=f"Dear team, [-]\n\nI drove 12 routes [{routes}]. I led 90 people [{routes}].")
    assert run().letter == []
    found = run(letter=True).letter
    assert "".join(s.text for s in found) == "Dear team,\n\nI drove 12 routes. I led 90 people."
    assert [bool(s.warning) for s in found] == [False, False, True]


def test_too_much_text(monkeypatch):
    def chat(*_, **__):
        raise LimitReached("too much")
    monkeypatch.setattr(model, "chat", chat)
    with pytest.raises(AppError) as error:
        run()
    assert "too much text to tailor" in error.value.message


def test_nothing_is_remembered(says):
    says(terms=["must|task|city routes"])
    run()
    assert {part.cache_info().currsize for part in (score.found_in, score.tokens, score.stem)} == {0}


def test_calls_at_the_same_time_share_the_limit(monkeypatch):
    monkeypatch.setattr(costs, "provider", lambda: "openai")
    with costs.spending(limited=True, most=1) as spent:
        with costs.reserved(0.004, 1e-6, 1000) as first:
            assert first == 1000 and spent.left == pytest.approx(0.005)
            with pytest.raises(LimitReached), costs.reserved(0.0049, 1e-6, 1000):
                pass
        assert spent.left == pytest.approx(0.01)


# ---------- Small parts ----------


@pytest.mark.parametrize("term, text, how", [
    ("Large Language Models", "Used LLMs daily", 0.7), ("machine learning", "ML pipelines", 0.7), ("test pumps", "Testing pumps", 0.7), ("CI/CD", "built CI/CD jobs", 1),
    ("Machine Learning (ML)", "ML work", 1), ("IT support", "in the support team", 0), ("wound care", "care of wounds", 0)])
def test_finding_terms(term, text, how):
    assert found_in(term, text) == how


def test_order_and_coverage():
    terms = [Term(text=t, must=m, skill=False, state=s) for t, m, s in (("tickets", True, "shown"), ("routes", False, "shown"), ("Hastus", True, "missing"))]
    assert in_order(["Cleaned vehicles", "Drove routes", "Sold tickets"], terms) == [2, 1, 0]
    assert coverage(terms, ["Sold tickets"], ["routes"]) == ["proven", "listed", ""]
    assert score.score(terms, ["Sold tickets", "Drove routes"], []) == 1


def test_claims():
    similar.load()
    known = Known(["Managed 12 routes with ML tools in Excel"], "Lead 5 teams", missing=["Hastus"])
    def problem(text):
        return bool(claim_problem(text, ["Managed 12 routes with ML tools in Excel"], known))
    assert not problem("Managed 12 routes with Machine Learning (ML) tools")
    assert problem("Managed 13 routes with ML tools") and problem("Managed 12 routes in Hastus") and problem("Managed 12 routes with Kubernetes")
    assert without_long_forms("Machine Learning (ML) tools", known) == "(ML) tools"


def test_lengths_and_skills():
    assert length_of("a" * 100) == length_of("a" * 200) == ""
    assert "cut about" in length_of("a" * 125) and "Too long" in length_of("a" * 260)
    assert split_skills("Cloud (AWS, Azure), C++, ") == ["Cloud (AWS, Azure)", "C++"]


def test_latest_jobs_first():
    resume = RESUME | {"experience": [e | {"start_date": s, "end_date": d} for e, s, d in (
        (RESUME["experience"][1], "2020", "2022"), (RESUME["experience"][0], "Mar 2023", "Present"), (RESUME["experience"][0], "2022", "Jan 2023"))]}
    order = by_date(pool_of(Profile(resume=resume, facts=[]), [], [], POSTING).entries)
    assert [e.head["start_date"] for e in order] == ["Mar 2023", "2022", "2020"]


def test_reading_a_finished_file_back():
    assert lost_values(["Test Person\nBus dri-\nver, Example Transit 2027 – 2029"], ["Test Person", "Example Transit", "2029", "Courier"]) == ["Courier"]


@pytest.mark.parametrize("label, kind, asked", [
    ("Cover letter", "file", True), ("Upload your cover letter (optional)", "file", True), ("Cover letter", "textarea", True), ("Resume", "file", False),
    ("How did you hear about us?", "text", False)])
def test_when_a_letter_is_asked_for(label, kind, asked):
    assert asks_for_letter(Field(id="a", label=label, kind=kind)) == asked


def test_two_letters_are_not_spelled_out_across_a_colon():
    assert not found_in("PA", "Provider: American Heart Association")
    assert found_in("PA", "Certified physician assistant")
    assert found_in("machine learning", "Projects: ML, statistics")


def test_two_letters_may_fit_by_chance():
    assert not found_in("operations research", "Built a circuit with AND/OR/NOT", 3)
    assert found_in("large language models", "Compared LLMs", 3)


def test_c_is_not_another_language():
    assert not found_in("C++", "Programmed a server in C") and not found_in("C", "Knows C++ and C#")
    assert found_in("C++", "Knows C, C++ and C#") and found_in("C#", "Services in C#.")


def test_courses_are_not_repeated(says):
    school = {"institution": "Test College", "degree": "Diploma", "courses": ["Road safety", "First aid"], "details": ["Led the safety club of 9 students"]}
    profile = Profile(resume=RESUME | {"education": [school]}, facts=[])
    pool = pool_of(profile, [], [], POSTING)
    number = next(e.id for e in pool.entries if e.kind == "education")
    club, courses = pool.entry(number).lines
    says(entries=["E1|1", "E2|1", f"{number}|2"], points=[f"{number}|{courses}|Completed courses in road safety and first aid",
                                                       f"{number}|{club}|Led the safety club of 9 students"])
    found = tailor(profile, [], [], JOB, POSTING, False)
    assert [p.text for p in entry(found, "Diploma").points] == ["Led the safety club of 9 students"]


def test_a_project_under_another_name_is_not_shown_twice(says):
    text = "Built a timetable app for 12 bus routes in the city"
    resume = RESUME | {"projects": [{"name": "Timetable Helper", "start_date": "2026", "highlights": [text]}]}
    entries = [Joined(id="x", kind="project", name="Route Agent", start_date="2026", files=["a.pdf"], facts=[
        Statement(text=text, source="a.pdf"), Statement(text="Tested it with 9 drivers for a month", source="a.pdf")])]
    pool = pool_of(Profile(resume=resume, facts=[]), entries, [], POSTING)
    [project] = [e for e in pool.entries if e.kind == "projects"]
    assert project.head["title"] == "Timetable Helper" and len(project.lines) == 2


def test_skills_without_a_group_are_kept(says):
    says(skills=["Excel", "Defensive driving", "Office: Ticketing", "Piloting"])
    assert [(g.name, [s.text for s in g.skills]) for g in run().skills] == [("Office", ["Ticketing"]), ("Skills", ["Excel", "Defensive driving"])]


def test_a_point_says_what_came_of_the_work(says):
    routes, depot = number_of("12 routes"), number_of("depot manager")
    says(points=[f"E1|{routes}|scale|Drive 12 city routes and help passengers with tickets", f"E1|{depot}|weekly plans|Assisted the depot manager with weekly schedules"])
    assert on(run(), "Bus driver")[1] == "Assisted the depot manager with weekly schedules"
    assert [p.impact for p in entry(run(), "Bus driver").points[:2]] == ["scale", ""]


def test_figures_that_no_point_uses_are_asked_for(says):
    routes, depot = number_of("12 routes"), number_of("depot manager")
    sent = says(points=[f"E1|{depot}|none|Assisted the depot manager with weekly schedules"],
                repaired=[f"E1|{routes}|scale|Drive 12 city routes and help passengers with tickets"])
    assert "Drive 12 city routes and help passengers with tickets" in on(run(), "Bus driver")
    asked = next(text for text in sent if "RESULTS THAT NO POINT USES YET" in text)
    assert f"E1 {routes}: Drove 12 routes" in asked


def test_the_same_job_is_not_analyzed_twice(says):
    routes = number_of("12 routes")
    before = Asked(title="Bus driver", terms=[Term(text="city routes", must=True, skill=False, state="shown")], conditions=[Condition(text="Clean licence", state="unclear")])
    sent = says(plan=[f"T1|follows|{routes}"], conditions=["Clean licence|met"], points=[f"E1|{routes}|scale|Drive 12 city routes and help passengers"])
    found = tailor(PROFILE, ENTRIES, OTHER, JOB, POSTING, False, before)
    assert not any(text.startswith(TERMS_PROMPT) for text in sent)
    assert found.title == "Bus driver" and [t.text for t in found.terms] == ["city routes"] and found.conditions[0].state == "met"


def test_a_letter_with_the_users_reason(says):
    sent = says(letter="Dear team, [-]\n\nMetro Lines runs 40 trams [-]. I led 90 people [-].")
    posting = POSTING + " We run 40 trams."
    letter = tailor_letter(PROFILE, ENTRIES, OTHER, JOB, posting, "I like trams")
    assert len(sent) == 1 and "WHY: I like trams" in sent[0]
    assert [bool(s.warning) for s in letter] == [False, False, True]  # what is about the employer claims nothing about the user
    with pytest.raises(AppError):
        tailor_letter(PROFILE, ENTRIES, OTHER, JOB, posting, "Gender: woman")
    assert len(sent) == 1

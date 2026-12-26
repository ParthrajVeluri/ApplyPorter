"""The checks that decide whether a proposed answer is used, with a scripted model."""
import json

import pytest

from backend.ai import model
from backend.ai.costs import LimitReached
from backend.ai.replies import AnswersAndDrafts, Draft, Drafts, ModelAnswers
from backend.drafting.draft_warnings import unknown_name
from backend.drafting.drafts import draft_answers, draft_length, is_general, job_text
from backend.filling import answers
from backend.filling.answers import answer_fields
from backend.filling.checks import check_answer
from backend.filling.form import Fact, Field, Profile, SavedDraft
from backend.profile.profile_lines import cited, profile_lines



@pytest.fixture(autouse=True)
def separate_drafts(monkeypatch):
    """Drafts in a call of their own, unless a test asks for the other way."""
    monkeypatch.setattr(answers, "drafts_at_once", lambda: False)


def reply(answers=(), **kinds):
    """What the model returns: the kinds of the fields, and answers as id|lines|answer."""
    return ModelAnswers(**{"opinion": [], "work_permission": [], "demographic": [], "consent": [],
                              "extra": [], **kinds}, answers=list(answers))


@pytest.fixture
def profile(resume, facts):
    return Profile(resume=resume, facts=facts)


def key_of(profile, value):
    return next(k for k, (_, v) in profile_lines(profile).items() if v == value)


def ask(monkeypatch, profile, kind="text", category="fact", lines=(), answer=(), options=(), **more):
    kinds = {} if category == "fact" else {category: [1]}
    result = reply([f"1|{','.join(lines)}|{a}" for a in answer], **kinds)
    monkeypatch.setattr(model, "chat", lambda *a, **k: result)
    field = Field(id="x", label="Question", kind=kind, options=list(options), **more)
    return answer_fields([field], profile)[0]


def test_uses_an_answer_from_the_resume(monkeypatch, profile, resume):
    name = resume["contact"]["name"]
    answer = ask(monkeypatch, profile, lines=[key_of(profile, name)], answer=[name.split()[0]])
    assert (answer.status, answer.values) == ("fill", [name.split()[0]])
    assert answer.sources == [f"Resume: {name}"]


@pytest.mark.parametrize("lines, answer", [
    (["R1"], ["Zorblatt"]),  # not what the cited line says
    (["R9999"], ["Yes"]),  # no such line
    ([], ["Yes"]),  # no source
    (["F1"], []),  # no answer
    (["F2"], ["2"]),  # fine: part of the line
])
def test_typed_answers_must_be_in_the_cited_lines(monkeypatch, profile, lines, answer):
    expected = "fill" if lines == ["F2"] else "blank"
    assert ask(monkeypatch, profile, lines=lines, answer=answer).status == expected


def test_choices_must_be_real_options(monkeypatch, profile):
    options = ["French", "Testish", "Mocklandic"]
    ok = ask(monkeypatch, profile, "choices", lines=["F3"], answer=["testish", "Mocklandic"], options=options)
    assert ok.values == ["Testish", "Mocklandic"]
    assert ask(monkeypatch, profile, "choice", lines=["F3"], answer=["German"], options=options).status == "blank"
    assert ask(monkeypatch, profile, "choice", lines=["F3"], answer=options[:2], options=options).status == "blank"


@pytest.mark.parametrize("kind, answer, status", [
    ("date", "2031-03-02", "fill"), ("month", "2031-03", "fill"),
    ("date", "2031-03-01", "blank"), ("date", "2031-02-03", "blank")])
def test_dates(monkeypatch, profile, kind, answer, status):
    assert ask(monkeypatch, profile, kind, lines=["F2"], answer=[answer]).status == status


def test_a_date_in_a_text_field_keeps_its_wording(monkeypatch, profile):
    assert ask(monkeypatch, profile, lines=["F2"], answer=["2031-03-02"]).values == ["March 2, 2031"]
    assert ask(monkeypatch, profile, lines=["F2"], answer=["2031-04-02"]).status == "blank"


def test_incomplete_date_is_not_completed(monkeypatch, resume):
    profile = Profile(resume=resume, facts=[Fact(topic="Start", value="March 2031", private=False)])
    assert ask(monkeypatch, profile, "date", lines=["F1"], answer=["2031-03-01"]).status == "blank"
    assert ask(monkeypatch, profile, "month", lines=["F1"], answer=["2031-03"]).status == "fill"


def test_questions_left_to_the_user(monkeypatch, profile, resume):
    yes = {"answer": ["Yes"], "options": ["Yes", "No"], "kind": "choice"}
    assert ask(monkeypatch, profile, category="consent", lines=["F1"], **yes).status == "blank"
    assert ask(monkeypatch, profile, category="demographic", lines=["R1"], **yes).status == "blank"
    assert ask(monkeypatch, profile, category="demographic", lines=["F1"], **yes).status == "blank"


@pytest.mark.parametrize("asked, known, status", [
    ("Testland", "testland", "fill"), ("Mockland", "Testland", "blank"),
    ("none", "Testland", "blank"), ("none", "none", "blank")])
def test_work_permission_is_only_for_the_same_country(monkeypatch, profile, asked, known, status):
    result = reply(["1|F1|Yes"], work_permission=[f"1|{asked}|{known}"])
    monkeypatch.setattr(model, "chat", lambda *a, **k: result)
    field = Field(id="x", label="Can you work here?", kind="choice", options=["Yes", "No"])
    assert answer_fields([field], profile)[0].status == status


@pytest.mark.parametrize("label, status", [
    ("Upload résumé", "attach"), ("Autofill from resume", "blank"),
    ("Cover letter", "blank"), ("Reference letter", "blank"), ("File 7", "blank")])
def test_only_the_resume_is_attached(monkeypatch, profile, label, status):
    monkeypatch.setattr(model, "chat", no_model)
    assert answer_fields([Field(id="x", label=label, kind="file")], profile)[0].status == status


def test_lines_may_be_cited_by_name(monkeypatch, profile, resume):
    answer = ask(monkeypatch, profile, lines=["contact.name"], answer=[resume["contact"]["name"]])
    assert answer.status == "fill"


def test_opinions_and_free_text(monkeypatch, profile):
    assert ask(monkeypatch, profile, "textarea", "opinion").status == "draft"
    assert ask(monkeypatch, profile, "textarea", "extra", lines=["F1"], answer=["Yes"]).status == "blank"
    assert ask(monkeypatch, profile, "choice", "extra", lines=["F1"], answer=["Yes"],
               options=["Yes", "No"]).status == "fill"


def draft(monkeypatch, profile, text, names=(), max_length=None, label="Why us?", posting="Example Ltd plans bus routes."):
    reply = Drafts(drafts=[Draft(id="1", text=text)], names=list(names))
    monkeypatch.setattr(model, "chat", lambda *a, **k: reply)
    field = Field(id="x", label=label, kind="textarea", max_length=max_length)
    return draft_answers([field], profile, posting)[0]


GOOD = "I can work in Testland."


def test_draft_with_sources(monkeypatch, profile):
    answer = draft(monkeypatch, profile, f"{GOOD} [F1] Example Ltd plans routes. [-]\n\nI speak Testish [F3].")
    assert answer.status == "draft"
    assert answer.values == [f"{GOOD} Example Ltd plans routes.\n\nI speak Testish."]
    assert "".join(s.text for s in answer.sentences) == answer.values[0]
    assert [s.sources for s in answer.sentences] == [
        ["Extra fact: Authorized to work in Testland: Yes"], [], ["Extra fact: Languages I work in: Testish and Mocklandic"]]
    assert not any(s.warning for s in answer.sentences)


@pytest.mark.parametrize("bad, words", [
    ("I raised sales by 987654 percent. [R1]", "987654"),
    ("I worked at Zorblatt. [R1]", "Zorblatt"),
    ("I plan routes with the tool Busplan. [F1]", "in the job description, but not"),
    ("I am passionate about buses. [-]", "feeling or motive"),
    ("I have planned routes for years.", "No line"),
    ("I have planned routes for years. [R9999]", "No line"),
])
def test_doubtful_sentences_stay_and_are_marked(monkeypatch, profile, bad, words):
    text = f"{GOOD} [F1] {bad} I speak Testish. [F3]" if "[" in bad else f"{GOOD} [F1] {bad}"
    posting = "Bus planner\nExample Ltd plans bus routes.\nYou know Busplan."
    answer = draft(monkeypatch, profile, text, posting=posting)
    assert bad.partition(" [")[0] in answer.values[0]  # nothing is removed
    warnings = [s.warning for s in answer.sentences]
    assert words in warnings[1] and warnings[0] == "" and not any(warnings[2:])


def test_a_draft_that_is_too_long_ends_after_a_sentence(monkeypatch, profile):
    answer = draft(monkeypatch, profile, f"{GOOD} [F1] " + "I can work here. [F1] " * 20, max_length=60)
    assert answer.values == [f"{GOOD} I can work here. I can work here."] and "60 characters" in answer.reason
    assert draft(monkeypatch, profile, "I can work " * 20 + "here. [F1]", max_length=60).status == "blank"


def test_names_may_have_a_short_ending():
    assert not unknown_name("LLMs", {"llm"})
    assert unknown_name("JavaScript", {"java"}) and unknown_name("Zorblatt", {"llm"})


def test_no_draft_without_anything_about_the_applicant(monkeypatch, profile):
    assert draft(monkeypatch, profile, "").status == "blank"


def test_each_question_gets_its_own_draft(monkeypatch, profile):
    calls = []

    def chat(task, text, answer_type, *_, **__):
        calls.append(answer_type)
        return Drafts(names=[], drafts=[Draft(id="2", text="I love buses. [-]"), Draft(id="1", text=f"{GOOD} [F1]"),
                                           Draft(id="3", text="")])
    monkeypatch.setattr(model, "chat", chat)
    fields = [Field(id=x, label=x, kind="textarea") for x in "abc"]
    answers = draft_answers(fields, profile, "Example Ltd plans bus routes.")
    assert [(a.id, a.status) for a in answers] == [("a", "draft"), ("b", "draft"), ("c", "blank")]
    assert calls == [Drafts]  # and no second request to check them


def test_length_of_drafts():
    def words(**more):
        return draft_length(Field(id="x", label="Why?", **more))
    assert (words(kind="textarea"), words(kind="text"), words(kind="textarea", max_length=400)) == (200, 40, 44)


def test_the_job_page_is_shortened_to_what_matters():
    page = "Driver\nExample Ltd\n" + "About our history. \n" * 400 + "What you will do\nDrive the blue bus.\n" + "More. \n" * 400
    text = job_text(page, 4000)
    assert text.startswith("Driver\nExample Ltd") and "Drive the blue bus." in text and len(text) == 4000


def test_reviewed_drafts_are_used_again(monkeypatch, resume, facts):
    monkeypatch.setattr(model, "chat", no_model)
    profile = Profile(resume=resume, facts=facts, drafts=[{"question": "What do you do well?", "text": "I listen."}])
    field = Field(id="x", label="What do you do well? *", kind="textarea")
    answer = answer_fields([field], profile)[0]
    assert (answer.status, answer.values, answer.reused) == ("draft", ["I listen."], True)


def test_only_general_drafts_are_kept(profile):
    page = "Bus planner at Example Ltd"
    assert is_general("What do you do well?", "I can work in Testland. I listen.", profile, page)
    assert not is_general("What do you do well?", "I plan for people like Example does.", profile, page)
    assert not is_general("Why do you want to work here?", "I like it.", profile, page)


def no_model(*_, **__):
    raise AssertionError("the model was asked")


def test_obvious_fields_need_no_model(monkeypatch, profile, resume):
    monkeypatch.setattr(model, "chat", no_model)
    fields = [Field(id=x, label="?", kind="text", field=x) for x in ("name", "email", "tel")]
    contact = resume["contact"]
    assert [a.values[0] for a in answer_fields(fields, profile)] == [
        contact["name"], contact["email"], contact["phone"]]


def test_a_question_answered_before_needs_no_model(monkeypatch, resume):
    monkeypatch.setattr(model, "chat", no_model)
    fact = Fact(id="f", topic="Shift", value="Night", questions=["Which shift suits you?"], private=False)
    profile = Profile(resume=resume, facts=[fact])
    field = Field(id="x", label="Which shift suits you?", kind="choice", options=["Day", "Night"])
    answer = answer_fields([field], profile)[0]
    assert (answer.status, answer.values, answer.fact) == ("fill", ["Night"], "f")
    for change in ({"label": "Which shift suits you least?"}, {"options": ["Night shift", "Day"]}):
        with pytest.raises(AssertionError):
            answer_fields([field.model_copy(update=change)], profile)


def test_suggestions_are_matched_without_the_model(monkeypatch, profile):
    monkeypatch.setattr(model, "chat", no_model)
    field = Field(id="x", label="City", kind="choice", wanted=["Sampleville"],
                     options=["Sampleville, Testland", "Other"])
    assert answer_fields([field], profile)[0].values == ["Sampleville, Testland"]


def test_only_checked_facts_are_shown_to_the_model(resume):
    facts = [Fact(topic=t, value="v", private=p) for t, p in (("a", False), ("b", True), ("c", None))]
    lines = profile_lines(Profile(resume=resume, facts=facts))
    assert [v[0] for k, v in lines.items() if k[0] == "F"] == ["a"]


def test_facts_and_drafts_in_one_call(monkeypatch, profile):
    calls = []

    def chat(task, text, answer_type, *_, **__):
        calls.append(answer_type)
        return reply(["2|F7|Two weeks"], opinion=[1, 3], drafts=[
            Draft(id="1", text=f"{GOOD} [F1] I love buses. [-]"), Draft(id="3", text="")])
    monkeypatch.setattr(model, "chat", chat)
    monkeypatch.setattr(answers, "drafts_at_once", lambda: True)
    fields = [Field(id=i, label=f"{i} is it?", kind=k) for i, k in (("why", "textarea"), ("pause", "text"), ("how", "textarea"))]
    why, pause, how = answer_fields(fields, profile, "Example Ltd")
    assert (why.status, why.values) == ("draft", [f"{GOOD} I love buses."]) and why.sentences[1].warning
    assert pause.values == ["Two weeks"] and how.status == "blank"
    assert calls == [AnswersAndDrafts]


@pytest.mark.parametrize("at_once", [True, False])
def test_without_a_login_open_questions_get_no_draft(monkeypatch, profile, at_once):
    asked = []

    def chat(task, text, answer_type, *_, **__):
        asked.append((answer_type, text))
        return reply(["2|F7|Two weeks"], opinion=[1, 3])
    monkeypatch.setattr(model, "chat", chat)
    monkeypatch.setattr(answers, "drafts_at_once", lambda: at_once)
    profile.drafts = [SavedDraft(question="What are you proud of?", text="My own words.")]
    fields = [Field(id="why", label="Why us?", kind="textarea"), Field(id="pause", label="How long is your notice?", kind="textarea"),
              Field(id="line", label="What do you like most about our company?", kind="text"),
              Field(id="proud", label="What are you proud of?", kind="textarea")]
    why, pause, line, proud = answer_fields(fields, profile, "Example Ltd", drafts=False)
    for left in (why, line):
        assert (left.status, left.reason, left.may_draft) == ("blank", answers.NEEDS_LOGIN, True)
    assert pause.values == ["Two weeks"]
    assert (proud.status, proud.values) == ("draft", ["My own words."])
    [(answer_type, text)] = asked
    assert answer_type is ModelAnswers and '"length"' not in text


def test_the_cost_limit_drops_drafts_first_and_then_optional_fields(monkeypatch, profile):
    asked = []

    def chat(task, text, *_, **__):
        questions = [json.loads(line) for line in text.partition("FIELDS\n")[2].splitlines()]
        asked.append(len(questions))
        if any("length" in q for q in questions) or len(questions) > 2 or len(asked) > 6:
            raise LimitReached("too dear")
        return reply(["1|F7|Two weeks", "2|F7|Two weeks"])
    monkeypatch.setattr(model, "chat", chat)
    monkeypatch.setattr(answers, "drafts_at_once", lambda: True)
    fields = [Field(id=str(i), label="Q", kind="textarea" if i < 2 else "text", required=i in (1, 3, 4)) for i in range(6)]
    found = answer_fields(fields, profile)
    assert [a.status for a in found] == ["blank", "blank", "fill", "fill", "fill", "fill"]
    assert [a.may_draft for a in found] == [True, True, False, False, False, False]
    assert asked[:4] == [6, 5, 4, 2]


@pytest.mark.parametrize("option, status", [("0-1", "blank"), ("2 days", "blank"), ("Two weeks", "fill")])
def test_numbers_in_options_are_not_estimated(monkeypatch, profile, option, status):
    assert ask(monkeypatch, profile, "choice", lines=["F7"], answer=[option],
               options=["0-1", "2 days", "Two weeks"]).status == status


def test_the_model_never_agrees_for_the_user(monkeypatch, profile):
    for kind in ("checkbox", "choice"):
        answer = ask(monkeypatch, profile, kind, lines=["F1"], answer=["I agree"], options=["I agree"])
        assert answer.status == "blank" and "agree" in answer.reason


def test_lines_may_be_cited_by_digits(profile):
    assert cited(profile_lines(profile), ["1", "R2", "9999", "F1"]) == ["R1", "R2", "F1"]


def test_links_need_no_model(monkeypatch, resume):
    monkeypatch.setattr(model, "chat", no_model)
    links = ["codeplace.example/me", "https://www.network.example/in/me"]
    profile = Profile(resume={"contact": {"name": "A B", "links": links}})
    fields = [Field(id="1", label="Codeplace URL", kind="text"), Field(id="2", label="Network profile", kind="url")]
    assert [a.values for a in answer_fields(fields, profile)] == [[link] for link in links]
    with pytest.raises(AssertionError):
        answer_fields([Field(id="3", label="Who told you about us on Codeplace or elsewhere?", kind="text")], profile)


def test_answers_say_what_the_question_is_about(monkeypatch, profile):
    kinds = {"opinion": [1], "work_permission": ["2|Testland|none", "3|none|none"], "demographic": [4], "consent": [5]}
    fields = [Field(id=str(i), label=f"Q{i}", kind="text") for i in range(1, 7)]
    monkeypatch.setattr(model, "chat", lambda *a, **k: reply(["6|F7|Two weeks"], **kinds))
    answers = answer_fields(fields, profile)
    assert [(a.category, a.country) for a in answers] == [
        ("opinion", None), ("work_permission", "Testland"), ("work_permission", None), ("demographic", None),
        ("consent", None), ("fact", None)]
    monkeypatch.setattr(model, "chat", lambda *a, **k: reply(cut_off=True))  # so the kinds are not certain
    assert {a.category for a in answer_fields(fields, profile)} == {None}


def test_answers_name_the_facts_they_used(monkeypatch, resume, facts):
    profile = Profile(resume=resume, facts=[{**f, "id": f["topic"]} for f in facts])
    answer = ask(monkeypatch, profile, lines=["F2"], answer=["2031"])
    assert (answer.used, answer.fact) == (["Earliest start date"], None)
    assert ask(monkeypatch, profile, lines=["F7"], answer=["Two weeks"]).fact == "Notice period"


def test_a_fact_about_one_country_does_not_answer_for_another():
    """Also when the model does not notice it, as happened with a question about citizenship."""
    lines = {"F1": ("Authorized to work in Canada", "Yes"), "R1": ("skills", "Python, SQL, C++"), "F2": ("Languages", "French, English")}

    def check(label, line, *values, kind="choice", options=("Yes", "No")):
        field = Field(id="1", label=label, kind=kind, options=list(options))
        return check_answer(field, "fact", [line], list(values), lines).values
    assert check("Are you a Singapore citizen?", "F1", "No") == []
    assert check("Can you work in the US?", "F1", "Yes") == []
    assert check("Can you work in Canada?", "F1", "Yes") == ["Yes"]
    # Of several answers, only those that a cited line names.
    languages = dict(kind="choices", options=["English (ENG)", "French (FRA)", "German (DEU)"])
    assert check("Languages", "R1", "English (ENG)", **languages) == []
    assert check("Languages", "F2", "English (ENG)", "German (DEU)", **languages) == ["English (ENG)"]
    assert check("Skills", "R1", "C++", "Java", kind="choices", options=["C++", "Java"]) == ["C++"]

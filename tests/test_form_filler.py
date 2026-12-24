"""The checks that decide whether a proposed answer is used, with a scripted model."""
import pytest

import form_filler as ff


@pytest.fixture(autouse=True)
def separate_drafts(monkeypatch):
    """Drafts in a call of their own, unless a test asks for the other way."""
    monkeypatch.setattr(ff, "drafts_at_once", lambda: False)


def reply(answers=(), **kinds):
    """What the model returns: the kinds of the fields, and answers as id|lines|answer."""
    return ff.ModelAnswers(**{"opinion": [], "work_permission": [], "demographic": [], "consent": [],
                              "extra": [], **kinds}, answers=list(answers))


@pytest.fixture
def profile(resume, facts):
    return ff.Profile(resume=resume, facts=facts)


def key_of(profile, value):
    return next(k for k, (_, v) in ff.profile_lines(profile).items() if v == value)


def ask(monkeypatch, profile, kind="text", category="fact", lines=(), answer=(), options=(), **more):
    kinds = {} if category == "fact" else {category: ["1"] if category == "opinion" else [1]}
    result = reply([f"1|{','.join(lines)}|{a}" for a in answer], **kinds)
    monkeypatch.setattr(ff, "chat", lambda *a, **k: result)
    field = ff.Field(id="x", label="Question", kind=kind, options=list(options), **more)
    return ff.answer_fields([field], profile)[0]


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
    profile = ff.Profile(resume=resume, facts=[ff.Fact(topic="Start", value="March 2031", private=False)])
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
    monkeypatch.setattr(ff, "chat", lambda *a, **k: result)
    field = ff.Field(id="x", label="Can you work here?", kind="choice", options=["Yes", "No"])
    assert ff.answer_fields([field], profile)[0].status == status


@pytest.mark.parametrize("label, status", [
    ("Upload résumé", "attach"), ("Lebenslauf hochladen", "attach"), ("Autofill from resume", "blank"),
    ("Cover letter", "blank"), ("Reference letter", "blank"), ("File 7", "blank")])
def test_only_the_resume_is_attached(monkeypatch, profile, label, status):
    monkeypatch.setattr(ff, "chat", no_model)
    assert ff.answer_fields([ff.Field(id="x", label=label, kind="file")], profile)[0].status == status


def test_lines_may_be_cited_by_name(monkeypatch, profile, resume):
    answer = ask(monkeypatch, profile, lines=["contact.name"], answer=[resume["contact"]["name"]])
    assert answer.status == "fill"


def test_opinions_and_free_text(monkeypatch, profile):
    assert ask(monkeypatch, profile, "textarea", "opinion").status == "draft"
    assert ask(monkeypatch, profile, "textarea", "extra", lines=["F1"], answer=["Yes"]).status == "blank"
    assert ask(monkeypatch, profile, "choice", "extra", lines=["F1"], answer=["Yes"],
               options=["Yes", "No"]).status == "fill"


def draft(monkeypatch, profile, *sentences, max_length=200):
    """Each sentence is (text, verdict, cited lines, names)."""
    def chat(task, text, answer_type, *_, **__):
        if answer_type is ff.Drafts:
            return ff.Drafts(drafts=[ff.Draft(id="1", text=" ".join(s[0] for s in sentences))])
        return ff.Review(verdicts=[",".join(lines) if v == "supported" else v for _, v, lines, _ in sentences],
                         names=[name for *_, names in sentences for name in names])
    monkeypatch.setattr(ff, "chat", chat)
    field = ff.Field(id="x", label="Why us?", kind="textarea", max_length=max_length)
    return ff.draft_answers([field], profile, "Example Ltd plans bus routes.")[0]


GOOD = ("I can work in Testland for Example Ltd.", "supported", ["F1"], ["Example Ltd", "work"])


def test_draft_with_sources(monkeypatch, profile):
    answer = draft(monkeypatch, profile, GOOD, ("Example Ltd plans routes.", "company", [], []))
    assert (answer.status, answer.reason) == ("draft", "")
    assert answer.values == ["I can work in Testland for Example Ltd. Example Ltd plans routes."]
    assert answer.sources == ["Extra fact: Authorized to work in Testland: Yes"]


@pytest.mark.parametrize("bad", [
    ("I raised sales by 987654 percent.", "supported", ["R1"], []),
    ("I worked at Zorblatt.", "supported", ["R1"], ["Zorblatt"]),
    ("I love buses.", "invented", [], []),
    ("I love buses.", "supported", ["R9999"], []),
    ("I can work " * 20 + "here.", "supported", ["F1"], []),
])
def test_bad_sentences_are_left_out(monkeypatch, profile, bad):
    answer = draft(monkeypatch, profile, bad, GOOD)
    assert answer.values == [GOOD[0]] and answer.reason
    assert draft(monkeypatch, profile, bad).status == "blank"


def test_names_may_have_a_short_ending():
    assert not ff.unknown_name("LLMs", {"llm"})
    assert ff.unknown_name("JavaScript", {"java"}) and ff.unknown_name("Zorblatt", {"llm"})


def test_verdicts_must_match_the_sentences(monkeypatch, profile):
    two = ("I can work in Testland. I love buses.", *GOOD[1:])
    assert draft(monkeypatch, profile, two).status == "blank"


def test_no_draft_without_anything_about_the_applicant(monkeypatch, profile):
    assert draft(monkeypatch, profile).status == "blank"
    assert draft(monkeypatch, profile, ("Example Ltd plans routes.", "company", [], [])).status == "blank"


def test_each_question_gets_its_own_draft(monkeypatch, profile):
    calls = []

    def chat(task, text, answer_type, *_, **__):
        calls.append(answer_type)
        if answer_type is ff.Drafts:
            return ff.Drafts(drafts=[ff.Draft(id="2", text="I love buses."), ff.Draft(id="1", text=GOOD[0]),
                                     ff.Draft(id="3", text="")])
        return ff.Review(verdicts=["F1", "invented"], names=[])
    monkeypatch.setattr(ff, "chat", chat)
    fields = [ff.Field(id=x, label=x, kind="textarea") for x in "abc"]
    answers = ff.draft_answers(fields, profile, "Example Ltd plans bus routes.")
    assert [(a.id, a.status) for a in answers] == [("a", "draft"), ("b", "blank"), ("c", "blank")]
    assert calls == [ff.Drafts, ff.Review]


def no_model(*_, **__):
    raise AssertionError("the model was asked")


def test_obvious_fields_need_no_model(monkeypatch, profile, resume):
    monkeypatch.setattr(ff, "chat", no_model)
    fields = [ff.Field(id=x, label="?", kind="text", field=x) for x in ("name", "email", "tel")]
    contact = resume["contact"]
    assert [a.values[0] for a in ff.answer_fields(fields, profile)] == [
        contact["name"], contact["email"], contact["phone"]]


def test_a_question_answered_before_needs_no_model(monkeypatch, resume):
    monkeypatch.setattr(ff, "chat", no_model)
    fact = ff.Fact(id="f", topic="Shift", value="Night", questions=["Which shift suits you?"], private=False)
    profile = ff.Profile(resume=resume, facts=[fact])
    field = ff.Field(id="x", label="Which shift suits you?", kind="choice", options=["Day", "Night"])
    answer = ff.answer_fields([field], profile)[0]
    assert (answer.status, answer.values, answer.fact) == ("fill", ["Night"], "f")
    for change in ({"label": "Which shift suits you least?"}, {"options": ["Night shift", "Day"]}):
        with pytest.raises(AssertionError):
            ff.answer_fields([field.model_copy(update=change)], profile)


def test_suggestions_are_matched_without_the_model(monkeypatch, profile):
    monkeypatch.setattr(ff, "chat", no_model)
    field = ff.Field(id="x", label="City", kind="choice", wanted=["Sampleville"],
                     options=["Sampleville, Testland", "Other"])
    assert ff.answer_fields([field], profile)[0].values == ["Sampleville, Testland"]


def test_only_checked_facts_are_shown_to_the_model(resume):
    facts = [ff.Fact(topic=t, value="v", private=p) for t, p in (("a", False), ("b", True), ("c", None))]
    lines = ff.profile_lines(ff.Profile(resume=resume, facts=facts))
    assert [v[0] for k, v in lines.items() if k[0] == "F"] == ["a"]


def test_facts_and_drafts_in_one_call(monkeypatch, profile):
    calls = []

    def chat(task, text, answer_type, *_, **__):
        calls.append(answer_type)
        if answer_type is ff.Review:
            return ff.Review(verdicts=["F1", "invented"], names=[])
        return reply(["2|F7|Two weeks"], opinion=[f"1|{GOOD[0]} I love buses.", "3|"])
    monkeypatch.setattr(ff, "chat", chat)
    monkeypatch.setattr(ff, "drafts_at_once", lambda: True)
    fields = [ff.Field(id=i, label=i, kind=k) for i, k in (("why", "textarea"), ("notice", "text"), ("how", "textarea"))]
    why, notice, how = ff.answer_fields(fields, profile, "Example Ltd")
    assert (why.status, why.values) == ("draft", [GOOD[0]]) and why.reason
    assert notice.values == ["Two weeks"] and how.status == "blank"
    assert calls == [ff.ModelAnswers, ff.Review]


def test_the_cost_limit_drops_drafts_first_and_then_optional_fields(monkeypatch, profile):
    asked = []

    def chat(task, text, *_, **__):
        questions = text.partition("FIELDS\n")[2].splitlines()
        asked.append(len(questions))
        if task == ff.ANSWER_AND_DRAFT or len(questions) > 2 or len(asked) > 3:
            raise ff.LimitReached("too dear")
        return reply(["1|F7|Two weeks", "2|F7|Two weeks"])
    monkeypatch.setattr(ff, "chat", chat)
    monkeypatch.setattr(ff, "drafts_at_once", lambda: True)
    fields = [ff.Field(id=str(i), label="Q", kind="textarea", required=i > 1) for i in range(4)]
    answers = ff.answer_fields(fields, profile)
    assert [a.status for a in answers] == ["blank", "blank", "fill", "fill"]
    assert answers[0].reason == ff.TOO_DEAR and asked[:3] == [4, 4, 2]


def test_a_draft_that_cannot_be_checked_is_not_used(monkeypatch, profile):
    def chat(task, text, answer_type, *_, **__):
        if answer_type is ff.Review:
            raise ff.LimitReached("too dear")
        return ff.Drafts(drafts=[ff.Draft(id="1", text=GOOD[0])])
    monkeypatch.setattr(ff, "chat", chat)
    [answer] = ff.draft_answers([ff.Field(id="x", label="Why?", kind="textarea")], profile, "")
    assert (answer.status, answer.reason) == ("blank", ff.TOO_DEAR)


@pytest.mark.parametrize("option, status", [("0-1", "blank"), ("2 days", "blank"), ("Two weeks", "fill")])
def test_numbers_in_options_are_not_estimated(monkeypatch, profile, option, status):
    assert ask(monkeypatch, profile, "choice", lines=["F7"], answer=[option],
               options=["0-1", "2 days", "Two weeks"]).status == status


def test_the_model_never_agrees_for_the_user(monkeypatch, profile):
    for kind in ("checkbox", "choice"):
        answer = ask(monkeypatch, profile, kind, lines=["F1"], answer=["I agree"], options=["I agree"])
        assert answer.status == "blank" and "agree" in answer.reason


def test_lines_may_be_cited_by_digits(profile):
    assert ff.cited(ff.profile_lines(profile), ["1", "R2", "9999", "F1"]) == ["R1", "R2", "F1"]


def test_links_need_no_model(monkeypatch, resume):
    monkeypatch.setattr(ff, "chat", no_model)
    links = ["codeplace.example/me", "https://www.network.example/in/me"]
    profile = ff.Profile(resume={"contact": {"name": "A B", "links": links}})
    fields = [ff.Field(id="1", label="Codeplace URL", kind="text"), ff.Field(id="2", label="Network profile", kind="url")]
    assert [a.values for a in ff.answer_fields(fields, profile)] == [[link] for link in links]
    with pytest.raises(AssertionError):
        ff.answer_fields([ff.Field(id="3", label="Who told you about us on Codeplace or elsewhere?", kind="text")], profile)


def test_answers_say_what_the_question_is_about(monkeypatch, profile):
    kinds = {"opinion": ["1|"], "work_permission": ["2|Testland|none", "3|none|none"], "demographic": [4], "consent": [5]}
    fields = [ff.Field(id=str(i), label=f"Q{i}", kind="text") for i in range(1, 7)]
    monkeypatch.setattr(ff, "chat", lambda *a, **k: reply(["6|F7|Two weeks"], **kinds))
    answers = ff.answer_fields(fields, profile)
    assert [(a.category, a.country) for a in answers] == [
        ("opinion", None), ("work_permission", "Testland"), ("work_permission", None), ("demographic", None),
        ("consent", None), ("fact", None)]
    monkeypatch.setattr(ff, "chat", lambda *a, **k: reply(cut_off=True))  # so the kinds are not certain
    assert {a.category for a in ff.answer_fields(fields, profile)} == {None}


def test_answers_name_the_facts_they_used(monkeypatch, resume, facts):
    profile = ff.Profile(resume=resume, facts=[{**f, "id": f["topic"]} for f in facts])
    answer = ask(monkeypatch, profile, lines=["F2"], answer=["2031"])
    assert (answer.used, answer.fact) == (["Earliest start date"], None)
    assert ask(monkeypatch, profile, lines=["F7"], answer=["Two weeks"]).fact == "Notice period"

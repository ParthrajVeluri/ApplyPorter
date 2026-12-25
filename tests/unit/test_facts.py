"""Learning from the user's own answers and self-identification. Learning may never ask a model."""
import json
from datetime import datetime, timedelta, timezone

import pytest
from conftest import ROOT

from backend import settings
from backend.ai import model
from backend.ai.replies import ModelAnswers, OptionLabel, SelfIdQuestion, SelfIdQuestions
from backend.filling import answers, self_id
from backend.filling.answers import answer_fields
from backend.filling.form import ASK_ONCE, Fact, Field, Profile
from backend.filling.known_answers import file_purpose
from backend.filling.self_id import option_label, self_id_answer
from backend.language import similar
from backend.language.labels import DECLINE, LABELS, SELF_ID
from backend.profile import learning
from backend.profile.facts import relevant, tokens
from backend.profile.learning import MAX_TOPIC, MAX_WORDINGS, Observation, classify, looks_secret, tidy


SECRET = "Zorbian"  # stands for a private answer that no model may see


class Model:
    """Labels options while filling, and records everything it is sent."""

    def __init__(self, kind="gender", labels=None):
        self.sent, self.labels, self.kind = [], labels or {}, kind

    def __call__(self, task, text, answer_type, *_, shared=(), **__):
        self.sent.append("\n".join([task, text, *shared]))
        items = [json.loads(line) for line in text.splitlines() if line.startswith("{")]
        if answer_type is SelfIdQuestions:
            return SelfIdQuestions(questions=[SelfIdQuestion(id=i["id"], kind=self.kind, options=[
                OptionLabel(option=o["option"], label=self.labels.get(o["text"], "unclear"))
                for o in i["options"]]) for i in items])
        return ModelAnswers(opinion=[], work_permission=[], consent=[], extra=[], answers=[],
                               demographic=[int(i["id"]) for i in items])


@pytest.fixture(autouse=True)
def no_model(monkeypatch):
    def refuse(*_, **__):
        raise AssertionError("learning asked a model")
    monkeypatch.setattr(model, "chat", refuse)
    monkeypatch.setattr(self_id, "_labelled", dict(self_id._labelled))


@pytest.fixture
def use(monkeypatch):
    def use(**settings):
        scripted = Model(**settings)
        monkeypatch.setattr(model, "chat", scripted)
        return scripted
    return use


@pytest.fixture
def words_only(monkeypatch):
    """As if Sentence Transformers were not installed."""
    monkeypatch.setattr(similar, "_model", None)
    monkeypatch.setattr(similar, "_missing", True)


def seen(value, label="Which shift suits you?", **more):
    return Observation(**{"id": "1", "label": label, "kind": "text", "values": [value], **more})


def learned(value="Day", **more):
    return Fact(**{"id": "f", "topic": "Shift", "value": value, "source": "learned", "private": False,
                      "questions": ["Which shift suits you?"], **more})


def learn(value, label="Which shift suits you?", facts=(), **more):
    return learning.learn([seen(value, label, **more)], list(facts))[0]


def test_a_new_answer_becomes_a_fact():
    change = learn("Night", category="fact")
    fact = change.fact
    assert (change.action, fact.topic, fact.value, fact.private) == ("add", "Which shift suits you?", "Night", False)
    assert fact.source == "learned" and fact.questions == ["Which shift suits you?"] and fact.id


def test_short_names():
    assert learn("a month", "What is your notice period?", category="fact").fact.topic == "Notice period"
    # Yes and no are only right for the exact question.
    question = "Are you not willing to relocate?"
    assert learn("Yes", question, kind="choice", options=["Yes", "No"], category="fact").fact.topic == question
    assert len(learn("x", "Shift " * 100, category="fact").fact.topic) <= MAX_TOPIC


def test_correcting_a_learned_fact():
    change = learn("Night", facts=[learned()])
    assert (change.action, change.expected, change.fact.value, change.fact.id) == ("update", "Day", "Night", "f")
    assert change.fact.previous["value"] == "Day"


@pytest.mark.parametrize("fact, more", [
    (learned(source="typed"), {}),  # the user wrote it on purpose
    (learned(questions=[], topic="Another topic"), {"fact": "f"}),  # was used, but for another question
])
def test_asks_before_changing_other_facts(fact, more):
    assert learn("Night", facts=[fact], category="fact", **more).action == "ask"


def test_a_similar_fact_is_never_changed_without_asking():
    fact = learned("Two weeks", topic="Notice period", questions=["What is your notice period?"])
    change = learn("One month", "Your notice period in weeks or months", [fact], category="fact")
    assert (change.action, change.expected, change.other.id, change.other.value) == ("similar", "Two weeks", "f", "One month")
    assert change.fact.id != "f" and len(change.other.questions) == 2 and "Notice period" in change.reason


def test_the_same_answer_only_adds_the_wording():
    change = learn("day", "Shift", [learned()], fact="f")
    assert (change.action, change.fact.value) == ("update", "Day")
    assert change.fact.questions == ["Which shift suits you?", "Shift"]
    assert learn("Day", facts=[learned()]).reason == "Already known"
    many = learned(questions=[f"q {i}" for i in range(20)])
    assert len(learn("Day", "Shift", [many], fact="f").fact.questions) == MAX_WORDINGS


@pytest.mark.parametrize("label, category, may_keep", [
    ("What do you think of us?", "opinion", True), ("Anything else?", "extra", True),
    ("How did you hear about Example Ltd?", "fact", True), ("Agreement to Arbitrate", "fact", False),
    ("How did you hear about us?", "fact", True),  # the word list knows better than the fill
    ("Terms", "consent", False), ("I agree to the privacy policy", None, False),
    ("Signature", "fact", False), ("Passport number", "fact", False), ("Numéro de passeport", None, False)])
def test_some_answers_are_not_saved(label, category, may_keep):
    change = learn("x", label, category=category)
    assert (change.action, change.may_keep) == ("skip", may_keep)
    assert learn("x", label, category=category, keep=True).action == ("add" if may_keep else "skip")


def test_long_answers_are_not_saved():
    assert learn("x", "Why do you want to work here?", kind="textarea", category="fact").action == "skip"
    change = learn("word " * 100, category="fact")
    assert (change.action, change.may_keep) == ("skip", True)


def test_secret_numbers_and_drafts_are_skipped():
    for value in ("4111 1111 1111 1111", "DE89 3704 0044 0532 0130 00"):
        change = learn(value, category="fact")
        assert (change.action, change.may_keep) == ("skip", False)
    assert learn("text", drafted=True).may_keep
    assert not looks_secret(["+1 (555) 010-9999", "2031-03-02", "Night"])


HERE = "Are you allowed to work in the country of this job? (visa)"


def test_the_right_to_work_needs_a_country():
    assert learn("Yes", HERE, category="work_permission").action == "skip"
    fact = learn("Yes", HERE, category="work_permission", country="Canada").fact
    assert fact.topic == f"{HERE} (Canada)" and fact.questions == []  # another form may mean another country
    for label in ("Do you need a visa for the US?", "Brauchen Sie ein Visum für Kanada? (visa)", "Work permit for Canada?"):
        assert learn("Yes", label).fact.questions == [label]
    assert learn("Yes", "Would you work with us on a visa?").action == "skip"
    # A visa and a permit are similar questions with opposite answers, so they are not compared.
    fact = learned("No", topic="Needs a visa for Canada", questions=[])
    assert learn("Yes", "Has a visa for Canada", [fact]).action == "add"


def test_unclear_questions_are_for_the_user():
    change = learn("44", "Zorb size")
    assert (change.action, change.fact.private) == ("unsure", True)


@pytest.mark.parametrize("label, category, options, kind", [
    ("Gender", None, [], "gender"), ("¿Tienes alguna discapacidad?", None, [], "disability"),
    ("Community", "demographic", [], "other"),  # found while filling
    ("Community", "fact", ["Yes", "No", "Prefer not to say"], None),  # missed while filling
    ("What faith do you follow?", "fact", [], None),  # only similar
])
def test_self_identification_is_private(label, category, options, kind):
    fact = learn("x", label, category=category, options=options).fact
    assert (fact.private, fact.kind, fact.maybe_private) == (True, kind, kind is None)


def test_a_private_fact_stays_private():
    fact = learned(private=True, source="learned")
    for value in ("Day", "Night"):
        change = learn(value, facts=[fact], category="fact")
        assert change.fact is None or change.fact.private is True


GENDER = {"Woman": "woman", "Lady": "woman", "Man": "man", "Rather skip this": DECLINE}


def test_self_identification_is_learned_and_reused_without_being_sent(use, resume):
    model = use(labels=GENDER)
    change = learn("Woman", "Gender", kind="choice", options=["Woman", "Man"])
    assert (change.fact.private, change.fact.kind, change.fact.labels) == (True, "gender", ["woman"]) and not model.sent
    typed = Fact(topic="Pronouns", value=SECRET, private=True, kind="pronouns")
    profile = Profile(resume=resume, facts=[change.fact, typed])

    def fill(*options, kind="choice", label="Your gender identity"):
        return answer_fields([Field(id="x", label=label, kind=kind, options=options)], profile)[0]
    assert fill("Male", "Female").values == ["Female"] and not model.sent  # common wordings are free
    assert fill("Man", "Lady").values == ["Lady"] and model.sent
    assert fill("Man", "Rather skip this").status == "blank"  # never a guess
    assert fill("Woman", "Lady").values == ["Woman"]  # the exact text wins
    model.kind = "pronouns"
    assert fill(kind="text").values == [SECRET]
    sent = "".join(model.sent)
    assert SECRET not in sent and "Extra fact" not in sent and "EXTRA FACTS" not in sent


VETERAN = {"I am not a protected veteran": "not_a_protected_veteran", "No military service": "not_a_veteran",
           "I am a protected veteran": "protected_veteran", "I am a veteran, not protected": "veteran_but_not_protected"}


@pytest.mark.parametrize("mine, options, expected", [
    ("not_a_veteran", ["I am not a protected veteran", "I am a protected veteran"], ["I am not a protected veteran"]),
    ("not_a_veteran", ["No military service", "I am not a protected veteran"], ["No military service"]),
    # Not being a protected veteran does not say whether someone served.
    ("not_a_protected_veteran", ["No military service", "I am a veteran, not protected"], []),
])
def test_broader_options(mine, options, expected):
    field = Field(id="x", label="Veteran status", kind="choice", options=options)
    fact = Fact(topic="Veteran", value="other words", private=True, kind="veteran", labels=[mine])
    assert self_id_answer(field, "veteran", {o: VETERAN[o] for o in options}, [fact])[0] == expected


def test_no_private_facts_means_blank(use, resume):
    model = use(labels=GENDER)
    field = Field(id="x", label="Gender", kind="choice", options=["Woman", "Man"])
    answer = answer_fields([field], Profile(resume=resume))[0]
    assert (answer.status, answer.reason) == ("blank", ASK_ONCE) and not model.sent


def test_unknown_details_of_a_fact_are_kept():
    fact = Fact.model_validate({**learned().model_dump(), "note": "mine"})
    assert learn("Night", facts=[fact]).fact.model_dump()["note"] == "mine"


def test_contact_details():
    change = learn("a@site.example", "E-mail", field="email")
    assert (change.action, change.fact.topic, change.fact.field) == ("add", "Email", "email")
    change = learn("b@site.example", "Your address", [change.fact], field="email")
    assert (change.action, change.expected) == ("update", "a@site.example")


def test_common_questions_need_no_model(use, resume):
    model = use()
    question = LABELS["self_identification"][0]
    fact = Fact(topic="Gender", value="x", private=True, kind="gender", labels=["woman"])
    field = Field(id="x", label=question["question"], kind="choice", options=list(question["options"]))
    [answer] = answer_fields([field], Profile(resume=resume, facts=[fact]))
    assert answer.category == "demographic"
    assert question["options"][answer.values[0]] == "woman" and not model.sent


def test_the_common_labels_are_valid():
    for question in LABELS["self_identification"]:
        assert set(question["options"].values()) <= {*SELF_ID[question["kind"]], DECLINE}
    assert set(LABELS["files"].values()) <= {"resume", "autofill", "cover_letter", "other"}
    for kind, labels in LABELS["options"].items():
        assert kind == "decline" or set(labels) <= set(SELF_ID[kind])


def test_common_options_are_labelled_right():
    """The free word list may leave an option to the model, but must not be wrong."""
    options = json.loads((ROOT / "tests/data/options.json").read_text(encoding="utf-8"))
    found = [(option_label(question, kind, option), label) for part in options.values()
             for question, kind, labels in part for option, label in labels.items()]
    assert all(mine in (None, right) for mine, right in found)
    assert sum(mine is not None for mine, _ in found) > len(found) / 2


def test_typed_facts():
    found = classify({"1": "Notice period", "2": "Gender", "3": "Authorized to work in Canada", "4": "Zorb size",
                         "5": "What faith do you follow?", "6": "Passport number"})
    assert {k: (f["private"], f["kind"], f["maybe_private"]) for k, f in found.items()} == {
        "1": (False, None, False), "2": (True, "gender", False), "3": (False, None, False), "4": (True, None, False),
        "5": (True, None, True), "6": (True, None, False)}


def test_without_the_library(words_only):
    assert learn("Woman", "Gender").fact.kind == "gender"
    assert learn("Day", category="fact").action == "add" and learn("Day").action == "unsure"
    assert classify({"1": "Notice period", "2": "Zorb"}) == {
        "1": {"private": False, "kind": None, "maybe_private": False},
        "2": {"private": True, "kind": None, "maybe_private": False}}
    assert file_purpose("CV") == "resume" and file_purpose("Zorb") is None
    assert tidy([learned(id="a"), learned(id="b")])[0] == []
    facts = [Fact(topic=f"Zorb {i} size", value="v" * 40, private=False) for i in range(200)]
    assert facts[77] in relevant(facts, ["What is your zorb 77 size?"])


def test_only_facts_that_fit_the_form_are_sent():
    facts = [Fact(id=str(i), topic=f"Years of experience with tool {i}", value="3", private=False) for i in range(300)]
    notice = Fact(id="n", topic="Notice period", value="Two weeks", private=False)
    private = Fact(id="p", topic="Notice period", value=SECRET, private=True)
    unchecked = Fact(id="u", topic="Notice period", value=SECRET)
    similar.load()
    chosen = relevant([*facts, notice, private, unchecked], ["How much notice do you need to give?", "Shift"])
    assert notice in chosen and private not in chosen and unchecked not in chosen
    assert sum(map(tokens, chosen)) <= settings.settings()["openai"]["max_fact_tokens"]
    assert relevant(facts[:5], []) == facts[:5]  # a few facts are all sent
    assert relevant(facts, []) == []


def test_tidying_up():
    old = (datetime.now(timezone.utc) - timedelta(days=200)).isoformat()
    facts = [learned(id="a", topic="Do you own a vehicle?"), learned(id="b", topic="Do you have your own car?"),
             learned(id="c", topic="Shoe size", updated=old), learned(id="d", topic="Hat size", updated=old, last_used="2999-01-01"),
             learned(id="e", topic="T-shirt colour", updated=old, source="typed"),
             learned(id="g", topic="Gender", kind="gender"), learned(id="h", topic="Gender", kind="gender")]
    assert tidy(facts) == ([["a", "b"]], ["c"])


# ---------- Voluntary questions without a saved answer ----------

def voluntary(resume, label, *options, facts=(), kind="choice", **more):
    field = Field(id="x", label=label, kind=kind, options=list(options))
    return answer_fields([field], Profile(resume=resume, facts=list(facts), **more))[0]


def test_voluntary_questions_are_declined_by_default(use):
    model = use()
    resume = {"contact": {}}
    for wording in LABELS["options"]["decline"]:
        answer = voluntary(resume, "Gender", "Woman", "Man", wording.capitalize())
        assert (answer.status, answer.values, answer.category, answer.fact) == ("fill", [wording.capitalize()], "demographic", None)
    for wording in ("I don’t wish to answer", "I decline to self-identify for this survey", "Prefer not to say."):
        assert voluntary(resume, "Veteran status", "I am a veteran", wording).values == [wording]
    assert voluntary(resume, "Race (select all)", "Asian", "White", "Decline to answer", kind="choices").values == ["Decline to answer"]
    assert not model.sent


def test_what_is_not_declined(use):
    model = use()
    resume, decline = {"contact": {}}, "I prefer not to say"
    assert voluntary(resume, "Gender", "Woman", "Man", decline, decline=False).status == "blank"
    assert voluntary(resume, "Gender", "Woman", "Man").status == "blank"
    assert voluntary(resume, "Gender", "Woman", decline, "Decline to state").status == "blank"  # which one?
    assert voluntary(resume, "Gender", "Woman", "No answer from me today").status == "blank"
    assert not model.sent
    # The user did answer this, so nothing is declined, whether or not the answer fits.
    woman = Fact(topic="Gender", value="Female", private=True, kind="gender", labels=["woman"])
    assert voluntary(resume, "Gender", "Male", "Female", decline, facts=[woman]).values == ["Female"]
    assert voluntary(resume, "Gender", "Man", "Nonbinary", decline, facts=[woman]).status == "blank"
    # An answer to another question does not stand in the way.
    assert voluntary(resume, "Veteran status", "I am a veteran", decline, facts=[woman]).values == [decline]


def test_only_voluntary_questions_are_declined(monkeypatch):
    nothing = ModelAnswers(opinion=[], work_permission=[], demographic=[], consent=[], extra=[], answers=[])
    monkeypatch.setattr(model, "chat", lambda *_, **__: nothing)
    for label in ("Which salary band do you expect?", "Do you agree to our terms?"):
        assert voluntary({"contact": {}}, label, "Yes", "No", "Prefer not to say").status == "blank"


def test_questions_that_only_the_model_recognizes_are_declined_too(use):
    use()
    options = ("Lefthanded", "Righthanded", "Prefer not to say")
    assert voluntary({"contact": {}}, "Tell us which group fits you", *options).values == ["Prefer not to say"]
    assert voluntary({"contact": {}}, "Tell us which group fits you", *options, decline=False).status == "blank"

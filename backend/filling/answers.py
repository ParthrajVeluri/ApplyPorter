"""Fills in one page: answer_fields() is the way in.

What is known goes first and costs nothing. The model gets the rest in one call, and checks.py
decides which of its answers are used. Nothing is stored or logged.
"""
import json

from backend.ai import model
from backend.ai.costs import asking, left_out, LimitReached
from backend.ai.prompts import ANSWER_AND_DRAFT, ANSWER_ONLY
from backend.ai.replies import AnswersAndDrafts, ModelAnswers
from backend.drafting.drafts import (
    check_draft, draft_size, is_open, job_text, MAX_PAGE_TOP, MAX_POSTING, reused_draft,
    wanted_length)
from backend.filling.checks import check_answer
from backend.filling.form import Answer, ASK_ONCE, blank, CHOICES, ONLY_YOU, OTHER_COUNTRY, Sentence
from backend.filling.known_answers import answer_files, asks_for_letter, known_answer
from backend.filling.self_id import answer_self_id, decline_self_id, is_labelled, self_id_kind
from backend.filling.simple_fields import key_of, plain
from backend.language.english import check_english
from backend.language.labels import WORDS
from backend.language.text import is_one_of, mentions, phrase
from backend.profile.facts import usable
from backend.profile.profile_lines import profile_lines, shared
from backend.settings import provider

QUESTIONS = 30  # most questions in one model call
LABELS_ENOUGH = 40  # characters of all questions together that show in which language a form is
NEEDS_LOGIN = "Log in to get a draft for this question"
LONG_LIST = 60  # longer option lists (countries, schools) are matched by Python instead


def drafts_at_once():
    """Whether the model writes drafts in the same call as the answers."""
    return provider() == "openai"


def answer_fields(fields, profile, posting="", drafts=True):
    """Return one checked Answer per field. drafts: whether the user may get drafts, which need a login."""
    check_english(" ".join(f.label for f in fields), "form", LABELS_ENOUGH)
    check_english(posting, "job page")
    answers = without_model(fields, profile, posting)
    if files := [f for f in fields if f.kind == "file"]:
        answers.update({a.id: a for a in answer_files(files, bool(profile.letter))})
    answers.update(answer_personal([f for f in fields if f.id not in answers], profile))
    answers.update(answer_with_model([f for f in fields if f.id not in answers], profile, posting, drafts))
    return [answers[f.id] for f in fields]


# ---------- Without a model ----------

def without_model(fields, profile, posting):
    """The answers that are certain already: a draft from before, the resume, a fact, or a blank for
    what only the user can do. {field id: Answer}"""
    keys = [key_of(f) for f in fields if not f.section]
    signing = any(is_one_of(plain(f.label), WORDS["signing_date"]) or
                  mentions(f.label, WORDS["signature"]) for f in fields)
    answers = {}
    for field in fields:
        if signing and key_of(field) in ("name", "full_name") and not field.section:
            # A name next to the date of today is a signature.
            answers[field.id] = blank(field, ONLY_YOU["signature"], "signature")
        elif profile.letter and asks_for_letter(field) and len(profile.letter) <= (field.max_length or len(profile.letter)):
            answers[field.id] = Answer(id=field.id, status="draft", values=[profile.letter], category="opinion", reused=True,
                                       reason="The cover letter that you reviewed for this job",
                                       sentences=[Sentence(text=profile.letter)])
        elif answer := reused_draft(field, profile, posting) or known_answer(field, profile, keys):
            answers[field.id] = answer
    return answers


def answer_personal(fields, profile):
    """Answers to questions about the user as a person, such as gender. {field id: Answer}"""
    fields = [f for f in fields if is_labelled(f) or f.kind in CHOICES and self_id_kind(f.label)]
    answers = {f.id: blank(f, ASK_ONCE) for f in fields}
    saved_or_declined(fields, answers, profile)
    for answer in answers.values():
        answer.category = "demographic"
    return answers


def saved_or_declined(fields, answers, profile):
    """Put in the user's saved answers, and "I don't want to answer" where there is none."""
    try:
        answers.update(answer_self_id(fields, profile))
    except LimitReached:
        pass  # they stay blank
    answers.update(decline_self_id([f for f in fields if answers[f.id].status == "blank"], profile))


# ---------- With the model ----------

def answer_with_model(rest, profile, posting, may_draft):
    """Ask the model, and ask for less when the limit of the page does not allow everything.
    {field id: Answer}"""
    if not rest:
        return {}
    answers = {}
    rest = sorted(rest, key=lambda f: not f.required)  # if the limit leaves some out, then these last
    lines = profile_lines(profile, [f.label for f in rest])
    size = QUESTIONS
    while rest:
        batch = rest[:size]
        try:
            answers.update(ask_fields(batch, profile, lines, posting, may_draft))
            rest = rest[size:]
        except LimitReached:
            drafts = [f for f in batch if may_draft and drafts_at_once() and is_open(f)]
            if drafts:  # facts matter more than drafts; the user can ask for this one later
                answers[drafts[-1].id] = blank(drafts[-1], left_out(), may_draft=True)
                rest = [f for f in rest if f is not drafts[-1]]
            elif len(batch) > 1:
                size = len(batch) // 2
            else:
                answers.update({f.id: blank(f, left_out()) for f in rest})
                break
    return answers


def ask_fields(fields, profile, lines, posting, may_draft):
    """Ask the model about these fields in one call, and check every answer. {field id: Answer}"""
    open_fields = [f for f in fields if may_draft and drafts_at_once() and is_open(f)]
    # Short numbers are easier for a small model to repeat than the page's own ids.
    numbered = {str(i): field for i, field in enumerate(fields, 1)}
    form = [describe_field(number, field, field in open_fields) for number, field in numbered.items()]
    page = job_text(posting, MAX_POSTING if open_fields else MAX_PAGE_TOP)
    text = f"JOB PAGE\n{page}\n\nFIELDS\n" + "\n".join(form)
    size = 80 + 15 * len(fields) + sum(map(draft_size, open_fields))
    with asking(len(fields) - len(open_fields), len(open_fields)):
        reply = model.chat(ANSWER_AND_DRAFT if open_fields else ANSWER_ONLY, text,
                           AnswersAndDrafts if open_fields else ModelAnswers, size, shared=shared(lines))

    answers = {}
    for number, field in numbered.items():
        answer = check_answer(field, reply.category(number), *reply.proposal(number), lines)
        if answer.status == "fill" and reply.wrong_country(number):
            answer = blank(field, OTHER_COUNTRY)
        if answer.status == "draft" and not may_draft:
            answer = blank(field, NEEDS_LOGIN, may_draft=True)
        answers[field.id] = answer
    personal = [field for number, field in numbered.items() if reply.category(number) == "demographic"]
    if personal:
        saved_or_declined(personal, answers, profile)
    if open_fields:
        put_in_drafts(numbered, answers, reply, lines, posting)
    note_facts(answers.values(), profile)
    if not reply.cut_off:
        note_kinds(numbered, answers, reply)
    return answers


def describe_field(number, field, is_draft):
    """One line about a field for the model."""
    item = {"id": number, "question": field.label[:1000 if is_draft else 400]}
    if field.kind != "text":
        item["kind"] = field.kind
    if 0 < len(field.options) <= LONG_LIST:
        item["options"] = field.options
    if is_draft:
        item["length"] = wanted_length(field)
    return json.dumps(item, ensure_ascii=False)


def put_in_drafts(numbered, answers, reply, lines, posting):
    """Add the drafts that came with the answers, with warnings about doubtful sentences."""
    for number, field in numbered.items():
        if answers[field.id].status != "draft":
            continue
        if reply.draft(number) is None:
            answers[field.id] = blank(field, "No draft was written yet", may_draft=True)
        else:
            answers[field.id] = check_draft(field, reply.draft(number), reply.names, lines, posting)


def note_facts(answers, profile):
    """Note which facts the answers used, and which one was used as a whole. The panel needs it to
    learn from corrections."""
    for answer in answers:
        if answer.fact is not None:
            continue
        used = [f for f in usable(profile.facts) if f.source_text in answer.sources]
        answer.used = [f.id for f in used if f.id]
        if answer.status == "fill" and len(answer.sources) == len(used) == 1 and (
                phrase(", ".join(answer.values)) == phrase(used[0].value)):
            answer.fact = used[0].id


def note_kinds(numbered, answers, reply):
    """Note what kind of question each field is, which decides later what may be learned from it."""
    for number, field in numbered.items():
        country = reply.country(number)
        answers[field.id].category = reply.category(number) if country is None else "work_permission"
        answers[field.id].country = country or None

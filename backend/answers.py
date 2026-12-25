"""Fills in one page: answer_fields() is the way in.

What is known goes first and costs nothing. The model gets the rest in one call, and checks.py
decides which of its answers are used. Nothing is stored or logged.
"""
import json

from backend import model
from backend.checks import check_answer
from backend.costs import asking, left_out, LimitReached
from backend.drafts import (
    check_draft, draft_size, is_open, job_text, MAX_PAGE_TOP, MAX_POSTING, reused_draft,
    wanted_length)
from backend.facts import usable
from backend.form import Answer, ASK_ONCE, CHOICES, ONLY_YOU, OTHER_COUNTRY
from backend.known_answers import answer_files, known_answer
from backend.labels import WORDS
from backend.profile_lines import profile_lines, shared
from backend.prompts import ANSWER_AND_DRAFT, ANSWER_ONLY
from backend.replies import AnswersAndDrafts, ModelAnswers
from backend.self_id import answer_self_id, decline_self_id, is_labelled, self_id_kind
from backend.settings import provider
from backend.simple_fields import key_of, plain
from backend.text import mentions, phrase

QUESTIONS = 30  # most questions in one model call
LONG_LIST = 60  # longer option lists (countries, schools) are matched by Python instead


def drafts_at_once():
    """Whether the model writes drafts in the same call as the answers."""
    return provider() == "openai"


def ask_fields(fields, profile, lines, posting, drafting=True):
    """Ask the model about these fields in one call, and check every answer."""
    drafting = drafting and drafts_at_once()
    open_fields = [f for f in fields if drafting and is_open(f)]
    # Short numbers are easier for a small model to repeat than the page's own ids.
    form = []
    for i, field in enumerate(fields, 1):
        item = {"id": str(i), "question": field.label[:1000 if field in open_fields else 400]}
        if field.kind != "text":
            item["kind"] = field.kind
        if 0 < len(field.options) <= LONG_LIST:
            item["options"] = field.options
        if field in open_fields:
            item["length"] = wanted_length(field)
        form.append(json.dumps(item, ensure_ascii=False))
    size = 80 + 15 * len(fields) + sum(map(draft_size, open_fields))
    page = job_text(posting, MAX_POSTING if open_fields else MAX_PAGE_TOP)
    text = f"JOB PAGE\n{page}\n\nFIELDS\n" + "\n".join(form)
    with asking(len(fields) - len(open_fields), len(open_fields)):
        reply = model.chat(ANSWER_AND_DRAFT if open_fields else ANSWER_ONLY, text,
                     AnswersAndDrafts if open_fields else ModelAnswers, size, shared=shared(lines))
    kinds = {field.id: reply.category(str(i)) for i, field in enumerate(fields, 1)}
    answers = {field.id: check_answer(field, kinds[field.id], *reply.proposal(str(i)), lines)
               for i, field in enumerate(fields, 1)}

    for i, field in enumerate(fields, 1):
        if answers[field.id].status == "fill" and reply.wrong_country(str(i)):
            answers[field.id] = Answer(id=field.id, status="blank", reason=OTHER_COUNTRY)
    if personal := [f for f in fields if kinds[f.id] == "demographic"]:
        try:
            answers.update(answer_self_id(personal, profile))
        except LimitReached:
            pass  # they stay blank
        answers.update(decline_self_id([f for f in personal if answers[f.id].status == "blank"], profile))
    if open_fields:
        for i, field in enumerate(fields, 1):
            if answers[field.id].status == "draft" and reply.draft(str(i)) is None:
                answers[field.id] = Answer(id=field.id, status="blank", reason="No draft was written yet", may_draft=True)
            elif answers[field.id].status == "draft":
                answers[field.id] = check_draft(field, reply.draft(str(i)), reply.names, lines, posting)
    for answer in answers.values():  # note which fact was used as a whole, to learn from corrections
        if answer.fact is None:
            used = [f for f in usable(profile.facts) if f"Extra fact: {f.topic}: {f.value}" in answer.sources]
            answer.used = [f.id for f in used if f.id]
            if answer.status == "fill" and len(answer.sources) == len(used) == 1 and (
                    phrase(", ".join(answer.values)) == phrase(used[0].value)):
                answer.fact = used[0].id
    if not reply.cut_off:
        for i, field in enumerate(fields, 1):
            country = reply.country(str(i))
            answers[field.id].category = kinds[field.id] if country is None else "work_permission"
            answers[field.id].country = country or None
    return answers


def answer_fields(fields, profile, posting=""):
    """Return one checked Answer per field."""
    keys = [key_of(f) for f in fields if not f.section]
    signing = any(plain(f.label) in map(phrase, WORDS["signing_date"]) or
                  mentions(f.label, WORDS["signature"]) for f in fields)
    answers = {}
    for field in fields:
        if signing and key_of(field) in ("name", "full_name") and not field.section:
            # A name next to the date of today is a signature.
            answers[field.id] = Answer(id=field.id, status="blank", reason=ONLY_YOU["signature"], category="signature")
        elif answer := reused_draft(field, profile, posting) or known_answer(field, profile, keys):
            answers[field.id] = answer
    files = [f for f in fields if f.kind == "file"]
    if files:
        answers.update({a.id: a for a in answer_files(files)})
    known = [f for f in fields if f.id not in answers and (
        is_labelled(f) or f.kind in CHOICES and self_id_kind(f.label))]
    answers.update({f.id: Answer(id=f.id, status="blank", reason=ASK_ONCE) for f in known})
    try:
        answers.update(answer_self_id(known, profile))
    except LimitReached:
        pass  # they stay blank
    answers.update(decline_self_id([f for f in known if answers[f.id].status == "blank"], profile))
    for field in known:
        answers[field.id].category = "demographic"
    rest = [f for f in fields if f.id not in answers]
    rest.sort(key=lambda f: not f.required)  # if the cost limit leaves some out, then these last
    lines = profile_lines(profile, [f.label for f in rest]) if rest else {}
    size = QUESTIONS
    while rest:
        batch = rest[:size]
        try:
            answers.update(ask_fields(batch, profile, lines, posting))
        except LimitReached:
            drafts = [f for f in batch if drafts_at_once() and is_open(f)]
            if drafts:  # facts matter more than drafts; the user can ask for this one later
                answers[drafts[-1].id] = Answer(id=drafts[-1].id, status="blank", reason=left_out(), may_draft=True)
                rest = [f for f in rest if f is not drafts[-1]]
            elif len(batch) > 1:
                size = len(batch) // 2
            else:
                answers.update({f.id: Answer(id=f.id, status="blank", reason=left_out()) for f in rest})
                break
            continue
        rest = rest[size:]
    return [answers[f.id] for f in fields]

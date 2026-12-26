"""Voluntary questions about the user: gender, ethnicity, disability, veteran status and so on.

The user's answers never go to a model. A model may only say what a question and its options
mean, and Python compares that with the user's answer. Without a saved answer, the option that
means "I don't want to answer" is chosen, unless the user switched that off.
"""
import json

from backend.ai import model
from backend.ai.prompts import SELF_ID_TASK
from backend.ai.replies import SelfIdQuestions
from backend.filling.checks import fits
from backend.filling.form import CHOICES, DECLINED, fill
from backend.language.labels import BROADER, DECLINE, LABELS, SELF_ID, WORDS
from backend.language.text import is_one_of, mentions, phrase
from backend.profile.facts import exact_options, same_question

# ---------- What a question asks, and what its options mean ----------

_labelled = {(q["question"], *q["options"]): (q["kind"], q["options"])
             for q in LABELS["self_identification"]}


def self_id_kind(text):
    """The kind of self-identification that a question names, "other" if it is not clear which
    one, or None."""
    kinds = [kind for kind, phrases in WORDS["self_identification"].items() if mentions(text, phrases)]
    return None if not kinds else kinds[0] if len(kinds) == 1 else "other"


def may_decline(options):
    """Whether one of the options says "I don't want to answer"."""
    return any(is_one_of(option, LABELS["options"]["decline"]) for option in options)


def kind_of(label, options):
    """The same for a question with its options, which tell if it is "Please check one of the boxes below"."""
    if kind := self_id_kind(label):
        return kind
    kinds = {kind for option in options if (kind := self_id_kind(option))}
    return kinds.pop() if len(kinds) == 1 and may_decline(options) else None


def option_label(question, kind, option):
    """What an option says, if its wording is a common one."""
    if may_decline([option]):
        return DECLINE
    direct = is_one_of(question, LABELS["direct_questions"].get(kind, []))
    known = [*([("yes", LABELS["yes"]), ("no", LABELS["no"])] if direct else []), *LABELS["options"].get(kind, {}).items()]
    return next((label for label, texts in known if is_one_of(option, texts)), None)


def known_labels(field):
    """(kind, {option: label}) if this needs no model, or None."""
    if found := _labelled.get((field.label, *field.options)):
        return found
    kind = kind_of(field.label, field.options)
    if kind in (None, "other") or not field.options:
        return None
    labels = {option: option_label(field.label, kind, option) for option in field.options}
    return None if None in labels.values() else (kind, labels)


def is_labelled(field):
    """Whether it is known what all options of a self-identification question mean."""
    return known_labels(field) is not None


def label_options(fields):
    """What each self-identification question asks and what its options mean.

    Returns {field id: (kind, {option: label})}. The user's answer is not involved.
    """
    result = {f.id: known for f in fields if (known := known_labels(f))}
    fields = [f for f in fields if f.id not in result]
    if not fields:
        return result
    form = "\n".join(json.dumps({"id": str(i), "question": f.label[:600], "options": [
        {"option": n, "text": text} for n, text in enumerate(f.options, 1)]}, ensure_ascii=False)
        for i, f in enumerate(fields, 1))
    size = 60 + sum(30 + 18 * len(f.options) for f in fields)
    found = {q.id: q for q in model.chat(SELF_ID_TASK, form, SelfIdQuestions, size).questions}
    for i, field in enumerate(fields, 1):
        question = found.get(str(i))
        if question:
            allowed = {*SELF_ID[question.kind], DECLINE}
            result[field.id] = (question.kind, {
                field.options[o.option - 1]: o.label for o in question.options
                if 0 < o.option <= len(field.options) and o.label in allowed})
            _labelled[(field.label, *field.options)] = result[field.id]
    return result


# ---------- Answers ----------


def meaning(label, meanings):
    """The options that mean this or, if there are none, something broader that is also true."""
    exact, broader = ([text for text, said in meanings.items() if said == wanted] for wanted in (label, BROADER.get(label, "")))
    return exact or broader


def self_id_answer(field, kind, meanings, facts):
    """The options that match the user's own answer, and the fact it came from."""
    mine = [f for f in facts if f.private and f.kind == kind and f.value.strip()]
    if kind == "other" or len(mine) != 1:
        return [], None
    fact = mine[0]
    if field.kind not in CHOICES:
        return [fact.value], fact
    if exact := exact_options(fact.answers(), field.options):
        return exact, fact
    labels = fact.labels or [option_label(fact.topic, kind, value) for value in fact.answers()]
    found = [meaning(label, meanings) for label in labels]
    if any(len(options) != 1 for options in found) or len(found) > 1 and field.kind != "choices":
        return [], None
    return [option for [option] in found], fact


def answer_self_id(fields, profile):
    """Answer self-identification questions from the user's own private answers."""
    kinds = {f.kind for f in profile.facts if f.private and f.kind and f.value.strip()}
    # A model is only asked what the options mean if there is an answer to compare them with.
    fields = [f for f in fields if kinds and (is_labelled(f) or self_id_kind(f.label) in {None, "other", *kinds})]
    answers = {}
    for field_id, (kind, meanings) in label_options(fields).items():
        field = next(f for f in fields if f.id == field_id)
        values, fact = self_id_answer(field, kind, meanings, profile.facts)
        if values and (field.kind in CHOICES or fits(values[0], field)):
            answers[field.id] = fill(field, values, fact.source_text, fact, None)
    return answers


def decline_option(field):
    """The one option that says that the user does not want to answer, or None."""
    if field.kind not in ("choice", "choices") or len(field.options) < 2:
        return None
    known = [phrase(text) for text in LABELS["options"]["decline"]]
    found = [o for o in field.options if phrase(o) in known] or [
        # "I decline to self-identify for this survey"
        o for o in field.options if any(len(k.split()) >= 3 and k in phrase(o) for k in known)]
    return found[0] if len(found) == 1 else None


def has_own_answer(field, facts):
    """Whether the user saved an answer that may be about this self-identification question."""
    kinds = {f.kind or self_id_kind(f.topic) for f in facts if f.private and f.value.strip()} - {None}
    known = known_labels(field)
    kind = known[0] if known else kind_of(field.label, field.options)
    return kind in kinds or bool(kinds) and kind is None or same_question(field, facts) is not None


def decline_self_id(fields, profile):
    """"I don't wish to answer" for the questions that the user has not answered. If there is an
    answer that did not fit, the field stays blank, because then the user did want to answer."""
    if not profile.decline:
        return {}
    return {f.id: fill(f, [option], DECLINED, category="demographic") for f in fields
            if (option := decline_option(f)) and not has_own_answer(f, profile.facts)}

"""Learning from the answers that the user enters by hand, and keeping the list of facts tidy.

Nothing is saved here: the functions propose changes, and the extension applies them on the
user's device. No model is asked. Word lists and similar.py decide, and the user is asked when
that is not clear.
"""
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel
from stdnum import iban

from backend.filling.form import CHOICES, Fact
from backend.filling.self_id import _labelled, option_label, self_id_by_options, self_id_kind
from backend.language import similar
from backend.language.labels import LABELS, WORDS
from backend.language.places import names_a_country
from backend.language.text import mentions, phrase, words
from backend.profile.facts import same_question


class Observation(BaseModel):
    """An answer the user gave in a form."""
    id: str
    label: str
    kind: str
    options: list[str] = []
    values: list[str]
    field: str | None = None  # "name", "email" or "tel"
    fact: str | None = None  # id of the fact whose whole value was filled in before
    drafted: bool = False  # the field held a draft
    keep: bool = False  # the user pressed "Save anyway"
    category: str | None = None  # what the question is, if that was found out while filling
    country: str | None = None  # for the right to work: the country it is about


class Change(BaseModel):
    """What learn() proposes to do with one answer of the user."""
    observation: str
    # add, update   save it
    # ask           the answer differs from a fact; the user chooses
    # similar       the user says whether it is the same as another fact
    # unsure        the user says whether to save it
    action: Literal["add", "update", "ask", "similar", "unsure", "skip"]
    fact: Fact | None = None
    expected: str | None = None  # value the existing fact must still have
    other: Fact | None = None  # for similar: the other fact with the new answer
    reason: str = ""
    may_keep: bool = False  # the panel offers "Save anyway"


SKIPPED = {
    "long": "A long answer, probably only for this application",
    "this_job": "Only about this company or application",
    "opinion": "A written answer for this application",
    "extra": "A written answer for this application",
    "consent": "Your agreement is asked for each time",
    "signature": "You sign each application yourself",
    "secret": "Never saved: passwords, payment details and identity numbers",
    "country": "It is not clear which country this is about. Add a fact that names it, such as "
               "“Authorized to work in Canada”",
}
NEVER = ("secret", "signature", "consent")
MAX_VALUE, MAX_TOPIC, MAX_WORDINGS = 300, 120, 10
OWN_DETAILS = {"name": "Full name", "email": "Email", "tel": "Phone"}


# ---------- What a question is about ----------


def looks_secret(values):
    """Whether an answer is a payment card or bank account number (they carry check digits)."""
    for value in values:
        if iban.is_valid(value):
            return True
        digits = [int(c) for c in value if c.isdecimal()]
        if 13 <= len(digits) <= 19 and all(c.isdecimal() or c in " -" for c in value.strip()):
            doubled = [d * 2 - 9 * (d > 4) for d in digits[-2::-2]]
            if (sum(digits[-1::-2]) + sum(doubled)) % 10 == 0:
                return True
    return False


def sort_question(label, options=(), category=None, long=False):
    """What a question is about: (group, kind, maybe). The group is one of the keys of
    form_labels.json's examples, "extra" or None if it is not clear. kind is set for certain
    self-identification; maybe says that it only resembles that.

    Whatever says that a question is special counts, because a wrong "ordinary" is worse than
    a wrong "special". category is what was found out while filling, long is for large text fields."""
    declines = any(phrase(o) in map(phrase, LABELS["options"]["decline"]) for o in options)
    kind = self_id_kind(label) or self_id_by_options(options)
    if kind or category == "demographic":
        return "self_identification", kind or "other", False
    if declines:  # nearly always, but some forms offer it for other questions too
        return "self_identification", None, True
    listed = next((g for g in ("secret", "signature", "consent", "work_permission", "this_job")
                   if mentions(label, WORDS[g])), None)
    group = listed or (category if category != "fact" else None)
    if group:
        return group, None, False
    near = similar.clear_kind(label)
    if near == "self_identification" or similar.maybe_private(label):
        return "self_identification", None, True
    if category == "fact" and near in ("consent", "opinion", None) and not (long and near == "opinion"):
        return "fact", None, False  # the fill has seen the whole form, so it knows better
    return near, None, False


# ---------- The change for one answer ----------


def now():
    """The time now, as it is saved in facts.json."""
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def merge(seen, facts, topic, private=False, kind=None, labels=(), reusable_wording=True, maybe=False):
    """The change that records an observation, given what it is about."""
    values = [v.strip() for v in seen.values if v.strip()]
    value = ", ".join(values)
    sure = True  # whether the fact is certainly about the same thing
    old = same_question(seen, facts)
    if not old and seen.field:
        old = next((f for f in facts if f.field == seen.field), None)
    if not old and kind not in (None, "other"):
        old = next((f for f in facts if f.private and f.kind == kind), None)
    if not old and (used := next((f for f in facts if seen.fact and f.id == seen.fact), None)):
        # It answered this question before the user corrected it, but the question may still be
        # a different one: "Do you need a visa?" is not "Can you work here?".
        old, sure = used, phrase(used.topic) == phrase(topic)
    if not old:
        old = next((f for f in facts if phrase(f.topic) == phrase(topic)), None)
        sure = False
    details = {"value": value, "values": values if len(values) > 1 else [], "updated": now(),
               "labels": list(labels), "source": "learned"}
    wording = [seen.label] if reusable_wording else []
    if not old:
        fact = Fact(id=str(uuid4()), topic=topic, questions=wording, field=seen.field, private=private,
                    kind=kind, maybe_private=maybe, **details)
        return Change(observation=seen.id, action="add", fact=fact)
    return change_of(seen, old, details, wording, private, kind, sure)


def change_of(seen, old, details, wording, private, kind, sure):
    """The change that puts a new answer into an existing fact. A private fact stays private."""
    value, labels = details["value"], details["labels"]
    stays = {"private": old.private or private, "kind": old.kind or kind,
             "questions": list(dict.fromkeys([*old.questions, *wording]))[-MAX_WORDINGS:]}
    same_meaning = labels and "other" not in labels and set(labels) == set(old.labels)
    if phrase(old.value) == phrase(value) or same_meaning:
        same = old.model_copy(update={**stays, "labels": labels or old.labels})
        if same == old:
            return Change(observation=seen.id, action="skip", reason="Already known")
        return Change(observation=seen.id, action="update", fact=same, expected=old.value)
    fact = old.model_copy(update={**details, **stays, "previous": {
        "value": old.value, "values": old.values, "labels": old.labels, "source": old.source}})
    if old.source == "typed" or not sure:
        # The user wrote the fact on purpose, or it may be about something else.
        return Change(observation=seen.id, action="ask", fact=fact, expected=old.value,
                      reason=f"You answered “{value}”, but your fact “{old.topic}” says “{old.value}”")
    return Change(observation=seen.id, action="update", fact=fact, expected=old.value)


def short_topic(seen):
    """A name for the fact: a common topic if the question is just that, or else the question.
    The question of a choice is always kept, because "Yes" is only right for its exact wording."""
    asked = set(words(seen.label))
    if seen.kind not in CHOICES:
        topics = [t for t, group in LABELS["topics"].items() if group == "fact" and set(words(t)) <= asked]
        if topics and (rows := similar.closeness([seen.label], topics)):
            score, topic = max(zip(rows[0], topics))
            if score >= similar.SAME:
                return topic
    label = " ".join(seen.label.split())
    return label if len(label) <= MAX_TOPIC else label[:MAX_TOPIC - 1].rstrip() + "…"


def comparable(fact):
    """Whether similar questions may be about this fact. Self-identification is compared by its
    kind, and the right to work differs by country and between a visa and a permit."""
    return not fact.kind and not mentions(" ".join([fact.topic, *fact.questions]), WORDS["work_permission"])


def similar_fact(seen, facts):
    """The fact that answers a similar question, or None."""
    facts = [f for f in facts if comparable(f)]
    texts = [(f, text) for f in facts for text in dict.fromkeys([f.topic, *f.questions])]
    rows = similar.closeness([seen.label], [text for _, text in texts])
    if not rows:
        return None
    score, i = max((score, i) for i, score in enumerate(rows[0]))
    return texts[i][0] if score >= similar.SAME else None


def skip(seen, why, may_keep=False):
    """Do not learn this answer. may_keep: whether the panel offers to save it anyway."""
    return Change(observation=seen.id, action="skip", reason=SKIPPED.get(why, why), may_keep=may_keep)


def learn_one(seen, facts):
    """The change for one answer of the user. What is unclear is asked, never guessed."""
    if not any(v.strip() for v in seen.values):
        return skip(seen, "Empty")
    if seen.kind in ("file", "password") or looks_secret(seen.values):
        return skip(seen, "secret")
    if seen.drafted and not seen.keep:
        return skip(seen, "opinion", True)

    old = same_question(seen, facts)
    if not old and seen.field in OWN_DETAILS:
        return merge(seen, facts, OWN_DETAILS[seen.field])
    group, kind, maybe = sort_question(seen.label, seen.options, seen.category, seen.kind == "textarea")
    kind, labels = labels_of(seen, kind)
    private = group == "self_identification"
    if group in NEVER:
        return skip(seen, group)
    if old:
        return merge(seen, facts, old.topic, private, kind, labels)
    if private:
        return merge(seen, facts, short_topic(seen), True, kind, labels, maybe=maybe)
    if group == "work_permission":
        return learn_work_permission(seen, facts)
    if not seen.keep and group in ("opinion", "extra", "this_job"):
        return skip(seen, group, True)
    if not seen.keep and sum(map(len, seen.values)) > MAX_VALUE:
        return skip(seen, "long", True)
    return learn_new(seen, facts, clear=group == "fact")


def labels_of(seen, kind):
    """The kind of a self-identification question, and what the chosen options mean, such as "woman".
    No labels if one of them is unclear."""
    if not kind:
        return kind, []
    if known := _labelled.get((seen.label, *seen.options)):
        kind, labels = known[0], [known[1].get(v) for v in seen.values]
    else:
        labels = [option_label(seen.label, kind, v) for v in seen.values]
    return kind, [] if None in labels else labels


def learn_work_permission(seen, facts):
    """An answer about the right to work is only worth keeping together with its country."""
    named = names_a_country(seen.label) or bool(seen.country) and mentions(seen.label, [seen.country])
    if not named and not seen.country:
        return skip(seen, "country")
    topic = short_topic(seen)
    return merge(seen, facts, topic if named else f"{topic} ({seen.country})", reusable_wording=named)


def learn_new(seen, facts, clear):
    """Add an ordinary answer, and ask first if it looks like a known fact or may be private.
    clear: whether it is certain that this is a fact AI may use."""
    change = merge(seen, facts, short_topic(seen), private=not clear)
    if change.action != "add" or seen.keep:
        return change
    if other := similar_fact(seen, facts):
        details = change.fact.model_dump(include={"value", "values", "updated", "labels", "source"})
        updated = change_of(seen, other, details, [seen.label], False, None, True)
        if updated.fact:
            return Change(observation=seen.id, action="similar", fact=change.fact, other=updated.fact,
                          expected=other.value, reason=f"You answered “{change.fact.value}”. Is this the same as "
                          f"your fact “{other.topic}: {other.value}”?")
    if not clear:
        change.action = "unsure"
        change.reason = f"You answered “{change.fact.value}”. Remember this for other forms?"
    return change


def learn(observations, facts):
    """Propose one change for each answer the user gave. Nothing is sent to a model."""
    similar.load()
    return [learn_one(seen, facts) for seen in observations]


# ---------- Facts typed in the panel or by hand ----------


def classify_one(topic):
    """Whether a fact may be shown to a model, judged by its topic."""
    for known, group in LABELS["topics"].items():
        start, _, rest = known.partition(" (")
        if group != "self_identification" and (
                phrase(topic) == phrase(known) or rest and phrase(topic).startswith(phrase(start))):
            return {"private": False, "kind": None, "maybe_private": False}
    group, kind, maybe = sort_question(topic)
    return {"private": group in (None, "self_identification", *NEVER), "kind": kind, "maybe_private": maybe}


def classify(topics):
    """What classify_one() finds for each fact, by its id."""
    similar.load()
    return {key: classify_one(topic) for key, topic in topics.items()}


# ---------- Tidying up ----------

UNUSED = timedelta(days=182)


def tidy(facts):
    """Facts the user may want to merge or remove: ([[id, id], ...], [id, ...])."""
    similar.load()
    before = (datetime.now(timezone.utc) - UNUSED).isoformat()
    unused = [f.id for f in facts if f.source == "learned" and (at := f.last_used or f.updated) and at < before]
    facts = [f for f in facts if comparable(f)]
    return [[facts[a].id, facts[b].id] for a, b in similar.pairs([f.topic for f in facts])], unused

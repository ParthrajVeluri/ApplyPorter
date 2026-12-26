"""Finding the user's extra facts that belong to a question or a form.

facts.json is on the user's device; the extension sends the facts along. A fact that is private,
or not known to be public, never leaves usable(), so no model sees it.
"""
from backend.language import similar
from backend.language.text import phrase, words
from backend.settings import settings


def usable(facts):
    """The facts that may be shown to a model."""
    return [f for f in facts if f.private is False and f.value.strip()]


def exact_options(values, options):
    """The options with exactly these texts, or [] if one is missing."""
    found = [next((o for o in options if phrase(o) == phrase(v) and words(v)), None) for v in values]
    return [] if None in found else found


def same_question(field, facts):
    """The one fact that answers exactly this question, or None."""
    asked = phrase(field.label)
    found = [f for f in facts if words(field.label) and f.value.strip()
             and asked in map(phrase, f.questions)]
    return found[0] if len(found) == 1 else None


# ---------- Choosing the facts for a form ----------


def tokens(fact):
    """About how many tokens a fact takes in a prompt."""
    return len(f"F100 {fact.topic}: {fact.value}\n".encode()) / 3.8


def fits_question(facts, questions):
    """How well each fact fits each question, from 0 to 1: one row for each question."""
    texts = [" / ".join([f.topic, *f.questions[:1]]) for f in facts]
    if (scores := similar.closeness(questions, texts)) is not None:
        return scores
    known = [set(words(text)) for text in texts]
    return [[len(asked & k) / len(k | {""}) for k in known] for asked in (set(words(q)) for q in questions)]


def within(items, order, size, left):
    """As many items as fit into a limit, taken in this order of their positions. They stay in their own order."""
    chosen = set()
    for i in order:
        if i not in chosen and size(items[i]) <= left:
            chosen.add(i)
            left -= size(items[i])
    return [items[i] for i in sorted(chosen)]


ENOUGH = 0.2  # a fact that fits less well than this does not help


def relevant(facts, questions):
    """The facts that may be sent for these questions: all of them if they are few, or else those
    that fit best. This keeps the cost of a form the same, however many facts there are."""
    facts = usable(facts)
    left = settings()["openai"]["max_fact_tokens"]
    if not left or sum(map(tokens, facts)) <= left:
        return facts
    turns = []
    for row in fits_question(facts, questions) if questions else []:
        ranked = sorted(((score + 0.02 * (fact.source == "typed"), i) for i, (score, fact) in
                         enumerate(zip(row, facts)) if score >= ENOUGH), reverse=True)
        # The best fact of every question comes before the second best of any.
        turns += [(turn, -score, i) for turn, (score, i) in enumerate(ranked[:20])]
    return within(facts, [i for _, _, i in sorted(turns)], tokens, left)

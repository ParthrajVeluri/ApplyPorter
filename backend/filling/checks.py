"""The checks between the model and the form. The model only proposes; what its cited lines do not
support stays blank.
"""
from datetime import datetime

from backend.filling.form import Answer, ASK_ONCE, CHOICES, OTHER_COUNTRY, UNKNOWN, WRITTEN
from backend.filling.simple_fields import same_text
from backend.language.dates import date_in
from backend.language.labels import LABELS
from backend.language.places import countries_in
from backend.language.text import phrase, words
from backend.profile.profile_lines import cited, describe


def squeeze(text):
    """A text without spaces and punctuation."""
    return "".join(words(text))


def written_in(answer, texts):
    """Whether every part of a typed answer comes from these texts."""
    known = {word for text in texts for word in words(text)} | {"http", "https", "www"}
    # Comparing without spaces allows a phone number to be grouped differently.
    return bool(words(answer)) and (
        all(word in known for word in words(answer))
        or any(squeeze(answer) in squeeze(text) for text in texts))


def match_option(answer, options):
    """The option with this text, or the only one that contains it."""
    same = [option for option in options if phrase(option) == phrase(answer)]
    if same:
        return same[0]
    near = [option for option in options if words(answer) and phrase(answer) in phrase(option)]
    return near[0] if len(near) == 1 else None


def fits(value, field):
    """Whether the page accepts this text in this kind of field."""
    if field.max_length and len(value) > field.max_length:
        return False
    try:
        if field.kind == "date":
            datetime.strptime(value, "%Y-%m-%d")
        elif field.kind == "month":
            datetime.strptime(value, "%Y-%m")
        elif field.kind == "year":
            datetime.strptime(value, "%Y")
        elif field.kind == "number":
            float(value)
    except ValueError:
        return False
    return True


def blank(field, reason):
    """No answer, with the reason that the user reads."""
    return Answer(id=field.id, status="blank", reason=reason)


def check_answer(field, category, references, values, lines):
    """Turn the model's proposal for one field into an answer, or a blank with the reason. This is
    what keeps made-up facts out of forms.

    category    what kind of question the model says it is
    references  the profile lines that it gave for the answer
    """
    if answer := by_category(field, category):
        return answer
    keys = cited(lines, references)
    if not keys or not values:
        return blank(field, UNKNOWN)
    texts = [lines[key][1] for key in keys]
    named = " ".join(f"{lines[key][0]} {lines[key][1]}" for key in keys)
    if not countries_in(field.label) <= countries_in(named):
        return blank(field, OTHER_COUNTRY)  # being allowed to work in one country says nothing about another
    check = check_choice if field.kind in CHOICES else check_typed
    values, problem = check(field, values, texts, named)
    return blank(field, problem) if problem else Answer(
        id=field.id, status="fill", values=values, sources=describe(lines, keys))


def by_category(field, category):
    """The answer to questions that the model may not decide, or None."""
    if category == "consent":
        return blank(field, "Needs your own agreement")
    if category == "demographic":  # answered by answer_self_id()
        return blank(field, ASK_ONCE)
    if category == "extra" and field.kind in WRITTEN:
        return blank(field, "Open question; left for you")
    if category == "opinion" and field.kind in WRITTEN:
        return Answer(id=field.id, status="draft")
    if field.kind == "checkbox" or field.kind == "choice" and len(field.options) == 1:
        # Ticking it is nearly always an agreement, and the model does not always notice.
        return blank(field, "Yours to tick if you agree")
    return None


def check_choice(field, values, texts, named):
    """The options that the proposal means and the cited lines support, or what is wrong: (values, problem)."""
    known = {word for text in texts for word in words(text)}
    if any(w[0][0].isdigit() and not {x for x in w if x.isdigit()} <= known for w in map(words, values) if w):
        return [], "Your profile does not state this number"  # such as years of experience
    values = list(dict.fromkeys(match_option(value, field.options) for value in values))
    if None in values:
        return [], "No option clearly matches your profile"
    if field.kind == "choice":
        return values, "More than one option seemed to fit" if len(values) > 1 else ""
    # Such as languages or skills: only those that a line names.
    plainly = LABELS["yes"] + LABELS["no"]
    values = [v for v in values if any(same_text(v, y) for y in plainly) or
              phrase(v) in phrase(named) or {w for w in words(v) if len(w) > 2} & set(words(named))]
    return values, "" if values else "The proposed answer is not in your resume or extra facts"


def check_typed(field, values, texts, named):
    """The text to enter, if the cited lines say it, or what is wrong: (values, problem)."""
    value = ", ".join(values)
    if field.kind in ("date", "month", "year"):
        supported = date_in(value, field.kind, texts)
    else:
        supported = written_in(value, texts)
        if not supported and len(texts) == 1 and date_in(value, "date", texts):
            value, supported = texts[0], True  # the same date, so keep the user's own wording
    if not supported:
        return [], "The proposed answer is not in your resume or extra facts"
    if field.max_length and len(value) > field.max_length:
        return [], f"The answer is longer than {field.max_length} characters"
    return [value], ""

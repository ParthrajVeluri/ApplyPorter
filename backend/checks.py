"""The checks between the model and the form. The model only proposes; what its cited lines do not
support stays blank.
"""
from datetime import datetime

from backend.dates import date_in
from backend.form import Answer, ASK_ONCE, CHOICES, OTHER_COUNTRY, UNKNOWN, WRITTEN
from backend.labels import LABELS
from backend.places import countries_in
from backend.profile_lines import cited, describe
from backend.simple_fields import same_text
from backend.text import phrase, words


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


def check_answer(field, category, references, values, lines):
    """Turn the model's proposal for one field into an answer, or a blank with the reason. This is
    what keeps made-up facts out of forms."""
    def blank(reason):
        return Answer(id=field.id, status="blank", reason=reason)

    if category == "consent":
        return blank("Needs your own agreement")
    if category == "demographic":  # answered by answer_self_id()
        return blank(ASK_ONCE)
    if category == "extra" and field.kind in WRITTEN:
        return blank("Open question; left for you")
    if category == "opinion" and field.kind in WRITTEN:
        return Answer(id=field.id, status="draft")
    if field.kind == "checkbox" or field.kind == "choice" and len(field.options) == 1:
        # Ticking it is nearly always an agreement, and the model does not always notice.
        return blank("Yours to tick if you agree")
    keys = cited(lines, references)
    if not keys or not values:
        return blank(UNKNOWN)

    texts = [lines[key][1] for key in keys]
    named = " ".join(f"{lines[key][0]} {lines[key][1]}" for key in keys)
    if not countries_in(field.label) <= countries_in(named):
        return blank(OTHER_COUNTRY)  # being allowed to work in one country says nothing about another
    known = {word for text in texts for word in words(text)}
    if field.kind in CHOICES and any(w[0][0].isdigit() and not {x for x in w if x.isdigit()} <= known
                                     for w in map(words, values) if w):
        return blank("Your profile does not state this number")  # such as years of experience
    if field.kind in CHOICES:
        values = list(dict.fromkeys(match_option(value, field.options) for value in values))
        if None in values:
            return blank("No option clearly matches your profile")
        if field.kind == "choices":  # such as languages or skills: only those that a line names
            plainly = LABELS["yes"] + LABELS["no"]
            values = [v for v in values if any(same_text(v, y) for y in plainly) or
                      phrase(v) in phrase(named) or {w for w in words(v) if len(w) > 2} & set(words(named))]
            if not values:
                return blank("The proposed answer is not in your resume or extra facts")
        if len(values) > 1 and field.kind != "choices":
            return blank("More than one option seemed to fit")
    else:
        if len(values) > 1:
            values = [", ".join(values)]
        if field.kind in ("date", "month", "year"):
            supported = date_in(values[0], field.kind, texts)
        else:
            supported = written_in(values[0], texts)
            if not supported and len(texts) == 1 and date_in(values[0], "date", texts):
                values, supported = texts, True  # the same date, so keep the user's own wording
        if not supported:
            return blank("The proposed answer is not in your resume or extra facts")
        if field.max_length and len(values[0]) > field.max_length:
            return blank(f"The answer is longer than {field.max_length} characters")
    return Answer(id=field.id, status="fill", values=values, sources=describe(lines, keys))

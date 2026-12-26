"""Answers that need no model: from the resume, from a fact that answers the question, or a blank
for what only the user can do. Certain matches only.
"""
from urllib.parse import urlsplit

from backend.filling.checks import fits
from backend.filling.form import Answer, CHOICES, ONLY_YOU, REMEMBERED, WRITTEN
from backend.filling.self_id import is_labelled
from backend.filling.simple_fields import (
    choose, from_resume, key_of, lookup, NOT_IN_RESUME, pick, plain, same_country, same_region,
    same_text, section_key, section_value, value_for)
from backend.language import similar
from backend.language.labels import LABELS, WORDS
from backend.language.text import mentions, phrase, words
from backend.profile.facts import same_question, usable

# ---------- Files ----------


def file_purpose(label):
    """What a file field is for: resume, autofill, cover_letter, other, or None if it is unclear."""
    if label in LABELS["files"]:
        return LABELS["files"][label]
    same = [kind for kind, texts in LABELS["file_examples"].items() if phrase(label) in map(phrase, texts)]
    return same[0] if same else similar.clear_kind(label, "file_examples")


def asks_for_letter(field):
    """Whether a field is for a cover letter: a file, or a text that is written in the form."""
    if field.kind == "file":
        return file_purpose(field.label) == "cover_letter"
    return field.kind == "textarea" and mentions(field.label, LABELS["file_examples"]["cover_letter"])


def answer_files(fields, letter=False):
    """Which file fields get the resume, and which the cover letter if there is one."""
    similar.load()
    reasons = {"autofill": "Optional autofill tool of the site; not needed",
               "cover_letter": "Click “Tailor resume” to get a cover letter, or attach your own"}
    return [Answer(id=f.id, status="attach") if (wants := file_purpose(f.label)) == "resume" else
            Answer(id=f.id, status="attach", values=["letter"]) if letter and wants == "cover_letter" else
            Answer(id=f.id, status="blank", reason=reasons.get(
                wants, "Not a resume field; please attach the file yourself"))
            for f in fields]


# ---------- Facts ----------


def fact_for(field, key, facts):
    """The one fact about this very thing, by the page's mark, its topic or a question it answered."""
    facts = usable(facts)
    if field.field and (found := next((f for f in facts if f.field == field.field), None)):
        return found
    asked = plain(field.label)
    known = {**lookup("simple_fields"), **lookup("not_in_resume")}
    found = [f for f in facts if words(field.label) and any(
        plain(text) == asked or key and known.get(plain(text)) == key for text in (f.topic, *f.questions))]
    return found[0] if len({phrase(f.value) for f in found}) == 1 else None


def known_fact(field, key, fact):
    """The answers of a fact as the field needs them, or []."""
    if field.kind not in CHOICES:
        return [fact.value] if fits(fact.value, field) else value_for(field, "graduation", fact.value) if (
            field.kind in ("date", "month", "year")) else []
    # Only the exact option, because "Yes" is not "Yes, but only with a visa".
    same = {"country": same_country, "region": same_region}.get(key, same_text)
    values = [found[0] for value in fact.answers() if (found := pick(field, value, same_text)
                                                       or pick(field, value, same))]
    return values if len(values) == len(fact.answers()) and (len(values) == 1 or field.kind == "choices") else []


# ---------- Everything else ----------


def site_name(link):
    """The name in a web address without its ending, such as ["github"]."""
    host = urlsplit(link if "//" in link else f"//{link}").hostname or ""
    return [part for part in host.split(".")[:-1] if part != "www"]


def fill(field, values, source, fact=None, category="fact"):
    """An answer that goes into the form. source: where it comes from, as the user reads it."""
    return Answer(id=field.id, status="fill", values=values, sources=[source], category=category,
                  fact=fact and fact.id, used=[fact.id] if fact and fact.id else [])


def blank(field, reason, category=None):
    """No answer, with the reason that the user reads."""
    return Answer(id=field.id, status="blank", reason=reason, category=category)


def known_answer(field, profile, keys=()):
    """An answer that needs no model, or None. keys: what each field on the page asks for."""
    if field.wanted:
        return from_suggestions(field)
    if field.kind == "file":
        return None
    if field.section:
        return from_entry(field, profile.resume)

    key = key_of(field)
    exact = same_question(field, profile.facts)
    if fact := exact or fact_for(field, key, profile.facts):
        if values := known_fact(field, key, fact):
            return fill(field, values, f"Extra fact: {fact.topic}: {fact.value}", fact, None if exact else "fact")
        if exact:
            return None
    if (key or field.field) and mentions(f"{field.group} {field.label}", WORDS["other_person"]):
        return blank(field, "About someone else, so left for you")
    return from_whole_resume(field, key, keys, profile.resume) or left_to_user(field, key, profile)


def from_suggestions(field):
    """The page suggested options for an answer that was found before: the ones that match it."""
    key = section_key(field) if field.section else key_of(field)
    found = [choose(field, key, value) for value in field.wanted]
    if not all(found):
        return blank(field, "No suggestion clearly matches")
    return Answer(id=field.id, status="fill", values=[value for [value] in found])


def from_entry(field, resume):
    """The answer to a field in a block, from the job, school and so on that the block is for."""
    values, reason = section_value(field, resume)
    if values and field.kind not in (*CHOICES, "date", "month") and not fits(values[0], field):  # dates can be partial
        values, reason = [], "The answer from your resume does not fit in this field"
    return fill(field, values, f"Resume: {values[0]}") if values else blank(field, reason)


def from_whole_resume(field, key, keys, resume):
    """The answer to a field about the applicant, such as the name, skills or a link, or None."""
    contact = resume.get("contact") or {}
    if key == "skills":
        if values := skills_for(field, resume.get("skills") or []):
            return fill(field, values, "Resume: skills")
    elif key and (keys.count(key) if keys else 1) == 1 or field.field:  # twice may be two people
        value = from_resume(key, field, resume, keys) if key else None
        value = value or contact.get({"tel": "phone"}.get(field.field, field.field)) if field.field else value
        values = value_for(field, key, value)
        if values and (field.kind in CHOICES or fits(values[0], field)):
            return fill(field, values, f"Resume: {value}")
    if key == "middle_name" and len(words(contact.get("name") or "")) == 2:
        return blank(field, "Not in your resume", "fact")
    if not key and field.kind in ("text", "url") and len(words(field.label)) <= 4:
        # A short label with the name of a site, such as "GitHub URL", asks for the link to it.
        links = [link for link in contact.get("links") or [] if set(words(field.label)) & set(site_name(link))]
        if len(links) == 1 and fits(links[0], field):
            return fill(field, links, f"Resume: {links[0]}")
    return None


def skills_for(field, skills):
    """The skills as this field wants them: one by one, as one text, or the options that match."""
    skills = [s for s in skills if s.strip()]
    if field.kind == "search":
        return skills
    if skills and field.kind in WRITTEN and fits(", ".join(skills), field):
        return [", ".join(skills)]
    if field.options and field.kind == "choices":
        return [found[0] for skill in skills if (found := pick(field, skill, same_text))]
    return []


def left_to_user(field, key, profile):
    """A blank answer for a field that a model could not or must not answer, or None."""
    if mentions(field.label, WORDS["ai_use"]):
        return blank(field, ONLY_YOU["ai_use"], "this_job")
    if field.kind != "textarea":
        group = next((g for g in ("secret", "signature", "consent", "this_job") if mentions(field.label, WORDS[g])), None)
        if plain(field.label) in map(phrase, WORDS["signing_date"]):
            group = "signature"
        if group and not (group == "consent" and field.kind not in CHOICES):
            return blank(field, ONLY_YOU[group], group)
    if field.kind == "checkbox" or field.kind == "choice" and len(field.options) == 1:
        if not is_labelled(field):  # ticking it is nearly always an agreement
            return blank(field, "Yours to tick if you agree")
    if key not in NOT_IN_RESUME:
        return None
    if key == "referral":
        return blank(field, ONLY_YOU["this_job"], "this_job")
    facts = usable(profile.facts)  # one of them may still say it in other words
    if facts and similar.load():
        [scores] = similar.closeness([field.label], [f.topic for f in facts])
        if max(scores) >= similar.KNOWN:
            return None
    return blank(field, REMEMBERED, None if key == "birth_date" else "fact")

"""Answers that need no model: from the resume, from a fact that answers the question, or a blank
for what only the user can do. Certain matches only.
"""
from urllib.parse import urlsplit

from backend import similar
from backend.checks import fits
from backend.facts import same_question, usable
from backend.form import Answer, CHOICES, ONLY_YOU, REMEMBERED, WRITTEN
from backend.labels import LABELS, WORDS
from backend.self_id import is_labelled
from backend.simple_fields import (
    choose, from_resume, key_of, lookup, NOT_IN_RESUME, pick, plain, same_country, same_region,
    same_text, section_key, section_value, value_for)
from backend.text import mentions, phrase, words

# ---------- Files ----------


def file_purpose(label):
    """What a file field is for: resume, autofill, cover_letter, other, or None if it is unclear."""
    if label in LABELS["files"]:
        return LABELS["files"][label]
    same = [kind for kind, texts in LABELS["file_examples"].items() if phrase(label) in map(phrase, texts)]
    return same[0] if same else similar.clear_kind(label, "file_examples")


def answer_files(fields):
    """Which file fields get the resume."""
    similar.load()
    reasons = {"autofill": "Optional autofill tool of the site; not needed",
               "cover_letter": "Cover letters are not written yet; attach your own if you have one"}
    return [Answer(id=f.id, status="attach") if (wants := file_purpose(f.label)) == "resume" else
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


def known_answer(field, profile, keys=()):
    """An answer that needs no model, or None. keys: what each field on the page asks for."""
    def fill(values, source, fact=None, category="fact"):
        return Answer(id=field.id, status="fill", values=values, sources=[source], category=category,
                      fact=fact and fact.id, used=[fact.id] if fact and fact.id else [])

    def blank(reason, category=None):
        return Answer(id=field.id, status="blank", reason=reason, category=category)

    if field.wanted:  # what the page suggests for an answer that was found before
        key = section_key(field) if field.section else key_of(field)
        found = [choose(field, key, value) for value in field.wanted]
        return Answer(id=field.id, status="fill", values=[v for [v] in found]) if all(found) else blank(
            "No suggestion clearly matches")
    if field.kind == "file":
        return None
    if field.section:
        values, reason = section_value(field, profile.resume)
        if values and field.kind not in (*CHOICES, "date", "month") and not fits(values[0], field):  # dates can be partial
            values, reason = [], "The answer from your resume does not fit in this field"
        return fill(values, f"Resume: {values[0]}") if values else blank(reason)

    key = key_of(field)
    exact = same_question(field, profile.facts)
    if fact := exact or fact_for(field, key, profile.facts):
        found = known_fact(field, key, fact)
        if found or exact:
            return found and fill(found, f"Extra fact: {fact.topic}: {fact.value}", fact, None if exact else "fact")
    if (key or field.field) and mentions(f"{field.group} {field.label}", WORDS["other_person"]):
        return blank("About someone else, so left for you")

    contact = profile.resume.get("contact") or {}
    if key == "skills":
        values = [s for s in profile.resume.get("skills") or [] if s.strip()]
        if values and field.kind == "search":
            return fill(values, "Resume: skills")
        if values and field.kind in WRITTEN and fits(", ".join(values), field):
            return fill([", ".join(values)], "Resume: skills")
        if field.options:
            values = [found[0] for value in values if (found := pick(field, value, same_text))]
            if values and field.kind == "choices":
                return fill(values, "Resume: skills")
    elif key and (keys.count(key) if keys else 1) == 1 or field.field:  # twice may be two people
        value = from_resume(key, field, profile.resume, keys) if key else None
        value = value or contact.get({"tel": "phone"}.get(field.field, field.field)) if field.field else value
        values = value_for(field, key, value)
        if values and (field.kind in CHOICES or fits(values[0], field)):
            return fill(values, f"Resume: {value}")
    if key == "middle_name" and len(words(contact.get("name") or "")) == 2:
        return blank("Not in your resume", "fact")
    if not key and field.kind in ("text", "url") and len(words(field.label)) <= 4:
        # A short label with the name of a site, such as "GitHub URL", asks for the link to it.
        links = [link for link in contact.get("links") or [] if set(words(field.label)) & set(site_name(link))]
        if len(links) == 1 and fits(links[0], field):
            return fill(links, f"Resume: {links[0]}")
    return left_to_user(field, key, profile, blank)


def left_to_user(field, key, profile, blank):
    """A blank answer for a field that a model could not or must not answer, or None."""
    if mentions(field.label, WORDS["ai_use"]):
        return blank(ONLY_YOU["ai_use"], "this_job")
    if field.kind != "textarea":
        group = next((g for g in ("secret", "signature", "consent", "this_job") if mentions(field.label, WORDS[g])), None)
        if plain(field.label) in map(phrase, WORDS["signing_date"]):
            group = "signature"
        if group and not (group == "consent" and field.kind not in CHOICES):
            return blank(ONLY_YOU[group], group)
    if field.kind == "checkbox" or field.kind == "choice" and len(field.options) == 1:
        if not is_labelled(field):  # ticking it is nearly always an agreement
            return blank("Yours to tick if you agree")
    if key in NOT_IN_RESUME:
        if key == "referral":
            return blank(ONLY_YOU["this_job"], "this_job")
        facts = usable(profile.facts)  # one of them may still say it in other words
        if facts and similar.load():
            [scores] = similar.closeness([field.label], [f.topic for f in facts])
            if max(scores) >= similar.KNOWN:
                return None
        return blank(REMEMBERED, None if key == "birth_date" else "fact")
    return None

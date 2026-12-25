"""Answers simple fields, such as first name, phone or employer, without asking a model.

A field is only answered if its whole label is on one of the lists in form_labels.json, and
if resume.json leaves no doubt about the answer. Otherwise the model gets it, or it stays blank.

Forms also have blocks to add, one for each job or school. Those are filled in from the
entries of the resume, also without a model.
"""
from datetime import date
from functools import cache

from backend.language.dates import as_date, is_now, read_date
from backend.language.labels import LABELS
from backend.language.places import country_codes, place_parts, regions
from backend.language.text import phrase, words

NOT_IN_RESUME = LABELS["not_in_resume"]
OPTIONAL = {"optional", "required", "opcional", "obligatorio", "facultatif", "obligatoire", "pflichtfeld"}
TOKENS = {"given-name": "first_name", "additional-name": "middle_name", "family-name": "last_name",
          "name": "full_name", "email": "email", "tel": "phone", "address-level2": "city",
          "address-level1": "region", "country": "country", "country-name": "country",
          "postal-code": "postal_code", "street-address": "address", "address-line1": "address",
          "address-line2": "address_2", "bday": "birth_date"}  # the page's autocomplete marks


def plain(label):
    """A label without words such as "(optional)"."""
    return phrase(" ".join(w for w in words(label) if w not in OPTIONAL))


@cache
def lookup(name, part=None):
    """{label: key} of one of the lists."""
    lists = LABELS[name][part] if part else LABELS[name]
    return {phrase(text): key for key, texts in reversed(lists.items()) for text in texts}


def key_of(field):
    """What a field asks for, such as "first_name", or None."""
    if field.autocomplete in TOKENS:
        return TOKENS[field.autocomplete]
    label = plain(field.label)
    return lookup("simple_fields").get(label) or lookup("not_in_resume").get(label)


# ---------- Matching with the options of a field ----------


def pick(field, value, same):
    """The only option for which same(option, value) is true, as a list."""
    found = [option for option in field.options if same(option, value)]
    return found[:1] if len(found) == 1 else []


def same_text(option, value):
    """Whether two texts have the same words."""
    return phrase(option) == phrase(value)


def near_text(option, value):
    """Whether one text contains the other."""
    return bool(words(value)) and (phrase(value) in phrase(option) or
                                   len(words(option)) > 1 and phrase(option) in phrase(value))


def same_country(option, value):
    """Whether two names mean the same country."""
    code = country_codes().get(phrase(value))
    return code is not None and country_codes().get(phrase(option)) == code


def degree_level(text):
    """bachelor, master and so on, or None if it is not clear."""
    text = phrase(text)
    found = [level for level, names in LABELS["degrees"].items() if any(phrase(n) in text for n in names)]
    return found[0] if len(found) == 1 else None


def same_degree(option, value):
    """Whether two degrees are of the same level."""
    level = degree_level(value)
    return level is not None and degree_level(option) == level


def same_region(option, value):
    """Whether an option is this state or province."""
    return any(same_text(option, name) for _, _, name in regions(value))


def choose(field, key, value):
    """The option that says the same as the value, as a list."""
    others = {"country": (same_country,), "region": (same_region,), "degree": (near_text, same_degree)}
    for same in (same_text, *others.get(key, (near_text,) if key not in ("first_name", "last_name") else ())):
        if found := pick(field, value, same):
            return found
    return []


# ---------- Answers from the resume ----------


def name_parts(name):
    """{first_name, last_name}, only for a name of two words."""
    parts = (name or "").replace(",", " , ").split()
    if len(parts) == 3 and parts[1] == ",":
        return {"first_name": parts[2], "last_name": parts[0]}
    if len(parts) != 2 or "," in parts:
        return {}
    first, last = parts
    if first.isupper() and len(first) > 1 and not last.isupper():  # YAMADA Taro
        first, last = last, first
    return {"first_name": first, "last_name": last}


def ends(entry):
    """When an entry ended, for comparing: (year, month). An entry that goes on ends last."""
    if is_now(entry.get("end_date") or "") or entry.get("start_date") and not entry.get("end_date"):
        return 9999, 12
    year, month, _ = read_date(entry.get("end_date"), entry=True)
    return year or 0, month or 0


def latest(entries, key):
    """The one entry that is clearly the latest, or None."""
    ranked = sorted(entries, key=key, reverse=True)
    if not ranked or not key(ranked[0])[0]:
        return None
    return ranked[0] if len(ranked) == 1 or key(ranked[0]) > key(ranked[1]) else None


def from_resume(key, field, resume, keys):
    """The value for one of the simple fields, or None. keys are all keys on the page."""
    contact = resume.get("contact") or {}
    name = contact.get("name")
    if key == "name":  # "Nom" is the family name if there is another field for the first name
        first, last = "first_name" in keys, "last_name" in keys
        key = "full_name" if first == last else "last_name" if first else "first_name"
        if first and last:
            return None
    if key == "full_name":
        return name
    if key in ("first_name", "last_name"):
        return name_parts(name).get(key)
    if key in ("email", "phone", "location"):
        return contact.get(key)
    if key in ("city", "region", "country"):
        return place_parts(contact.get("location")).get(key)
    if key in ("current_company", "current_title"):
        entry = latest(resume.get("experience") or [], ends)
        today = date.today()
        now = entry and ends(entry) >= (today.year, today.month)
        recent = {"recent", "previous", "last"} & set(words(field.label))
        return entry.get("company" if key == "current_company" else "title") if now or entry and recent else None
    if key in ("school", "degree", "major", "graduation", "gpa"):
        entry = latest(resume.get("education") or [], ends)
        names = {"school": "institution", "major": "field", "graduation": "end_date"}
        return entry.get(names.get(key, key)) if entry else None
    return None


def value_for(field, key, value):
    """[value] as the field needs it, or [] if it does not fit."""
    if not value:
        return []
    if key == "graduation":
        value = as_date(field, value, "year" if "year" in words(field.label) else None)
        return [value] if value else []
    if field.options:
        return choose(field, key, value)
    if field.kind == "number":
        value = value.partition("/")[0].strip()
    return [value]


# ---------- Blocks to add, such as one for each job ----------

PARTS = {"title": "title", "company": "company", "location": "location", "school": "institution",
         "degree": "degree", "major": "field", "gpa": "gpa", "name": "name", "issuer": "issuer",
         "link": "link"}


def section_kind(label):
    """experience, education, certifications, projects, links, or None."""
    label = plain(label)
    exact = lookup("sections")
    if label in exact:
        return exact[label]
    found = {kind for text, kind in exact.items() if text in label and len(words(text)) > 1}
    return found.pop() if len(found) == 1 else None


def entries_of(kind, resume):
    """The entries of the resume for one kind of section."""
    if kind == "links":
        return [{"url": link} for link in (resume.get("contact") or {}).get("links") or []]
    if kind == "certifications":
        return [{**c, "end_date": c.get("date")} for c in resume.get(kind) or []]
    return resume.get(kind) or []


def section_key(field):
    """The part of an entry that a field in a block asks for, such as "company"."""
    known = lookup("section_fields", section_kind(field.section))
    short = field.label.split("(")[0]  # "To (Actual or Expected)"
    for label in (field.label, short):
        if plain(label) in known:
            return known[plain(label)]
    if field.kind == "checkbox" and field.options:  # its label can be the heading of the block
        return known.get(plain(field.options[0]))
    if field.group:  # "Month" in a box called "Start date"
        for group in (field.group, field.group.split("(")[0]):
            if key := known.get(plain(f"{group} {field.label}")):
                return key
    return None


def section_value(field, resume):
    """(values, reason) for a field in the block that was added for one entry of the resume."""
    kind = section_kind(field.section)
    entries = entries_of(kind, resume) if kind else []
    key = section_key(field) if kind else None
    if key is None or not 0 <= field.row < len(entries):
        return [], "Your resume does not say this"
    entry = entries[field.row]
    if key == "now":
        now = ends(entry) == (9999, 12)
        if field.kind == "checkbox":
            return (field.options[:1], "") if now else ([], "")
        yes = pick(field, None, lambda option, _: any(same_text(option, y) for y in LABELS["yes" if now else "no"]))
        return yes, "" if yes else "Your resume does not say this"
    side, _, part = key.partition("_")
    if side in ("start", "end"):
        text = entry.get(f"{side}_date") or ""
        if side == "end" and ends(entry) == (9999, 12):
            return [], ""  # it has not ended, so there is nothing to fill in
        value = as_date(field, text, part or None)
        return ([value], "") if value else ([], f"Your resume only says “{text}”" if text else "Your resume gives no date")
    if key == "text":
        points = entry.get("highlights") or [*(entry.get("honors") or []), *(entry.get("details") or [])]
        text = ""
        for point in points:  # as many whole points as fit
            longer = f"{text}\n• {point}".strip() if len(points) > 1 else point
            if field.max_length and len(longer) > field.max_length:
                break
            text = longer
        return ([text], "") if text else ([], "Your resume does not say this")
    value = entry.get("url" if key == "url" else PARTS[key])
    if not value:
        return [], "Your resume does not say this"
    found = value_for(field, key, value)
    return (found, "") if found else ([], f"No option clearly matches “{value}”")

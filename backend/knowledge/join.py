"""Joins what several files say into one list of entries. Free: no model is asked.

The same job or project in two files becomes one entry with the statements of both. If the files
disagree, the newest one counts. The user's corrections are applied last, so that reading a file
again does not undo them.
"""
from pydantic import BaseModel

from backend.knowledge.read_file import Entry, Statement
from backend.language import similar
from backend.language.dates import is_now, read_date
from backend.language.text import phrase, words

ALIKE = 0.8  # how close the descriptions of two entries with the same dates must be
LONG = 6  # words in a statement that two different entries would hardly share
VALUES = ("role", "where", "start_date", "end_date", "link")


class FileEntries(BaseModel):
    """What was read from one file."""
    name: str
    changed: float = 0  # when the file was changed
    entries: list[Entry] = []
    other: list[Statement] = []


class Correction(BaseModel):
    """What the user changed in an entry. It is kept apart from what was read."""
    id: str
    hidden: bool = False
    values: dict[str, str] = {}  # part of the entry -> what it should say
    facts: dict[str, str] = {}  # statement as read -> as corrected, or "" to leave it out


class Joined(Entry):
    """An entry of the knowledge base."""
    id: str
    hidden: bool = False


def plain_name(name):
    """A name without spaces, dots and case: "Chat App" is "ChatApp"."""
    return "".join(words(name))


def years(entry):
    """The years in which an entry starts and ends, as far as they are known."""
    return {year for part in (entry.start_date, entry.end_date) if (year := read_date(part, entry=True)[0])}


def period(entry):
    """(first year, last year) of an entry, or None. Something that started and has no end goes on."""
    found = years(entry)
    if not found:
        return None
    goes_on = entry.start_date and (not entry.end_date or is_now(entry.end_date))
    return min(found), 9999 if goes_on and entry.kind == "job" else max(found)


def disagree(a, b):
    """Whether the dates say that two entries are different ones: neither is within the time of the other."""
    one, other = period(a), period(b)
    return bool(one and other) and (one[0] > other[1] or other[0] > one[1])


def describe(entry):
    """An entry in a few words, to compare it with others."""
    return " ".join([entry.name, entry.role, *(fact.text for fact in entry.facts[:3])])[:400]


def statements(entry):
    """What an entry says, without short statements that many entries may share."""
    return {phrase(fact.text) for fact in entry.facts if len(words(fact.text)) >= LONG}


def same_entry(a, b):
    """Whether two entries are about the same thing."""
    if a.kind != b.kind and "other" not in (a.kind, b.kind):
        return False
    if {plain_name(n) for n in (a.name, *a.also)} & {plain_name(n) for n in (b.name, *b.also)}:
        # Two jobs at one employer, or two degrees of one school, are two entries.
        return not disagree(a, b) and (not a.role or not b.role or phrase(a.role) == phrase(b.role))
    if statements(a) & statements(b) and not disagree(a, b) and (not a.role or not b.role or phrase(a.role) == phrase(b.role)):
        return True  # the same project under another name
    if not years(a) or years(a) != years(b) or a.kind not in ("project", "course", "volunteering"):
        return False
    rows = similar.closeness([describe(a)], [describe(b)])
    return bool(rows) and rows[0][0] >= ALIKE


def add_to(entry, more):
    """Put what another file says into an entry. What the entry has already comes first."""
    if plain_name(more.name) != plain_name(entry.name):
        entry.also = [*dict.fromkeys([*entry.also, more.name, *more.also])]
    for part in VALUES:
        if not getattr(entry, part):
            setattr(entry, part, getattr(more, part))
    known = {phrase(fact.text) for fact in entry.facts}
    entry.facts += [fact for fact in more.facts if phrase(fact.text) not in known]
    listed = {plain_name(skill) for skill in entry.skills}
    entry.skills += [skill for skill in more.skills if plain_name(skill) not in listed]
    entry.files = [*dict.fromkeys([*entry.files, *more.files])]


def join(files, corrections=()):
    """(the entries of all files, their other statements), the newest file first."""
    similar.load()
    entries, other = [], []
    for file in sorted(files, key=lambda f: -f.changed):
        for found in file.entries:
            if old := next((e for e in entries if same_entry(e, found)), None):
                add_to(old, found)
            else:
                entries.append(found.model_copy(deep=True))
        known = {phrase(fact.text) for fact in other}
        other += [fact for fact in file.other if phrase(fact.text) not in known]
    changed = {c.id: c for c in corrections}
    taken, joined = {}, []
    for entry in entries:
        base = f"{entry.kind} {plain_name(entry.name)} {plain_name(entry.role)}".strip()
        taken[base] = taken.get(base, 0) + 1
        number = base if taken[base] == 1 else f"{base} {taken[base]}"
        joined.append(corrected(Joined(id=number, **entry.model_dump()), changed.get(number)))
    return joined, other


def corrected(entry, change):
    """An entry with the user's corrections."""
    if not change:
        return entry
    values = {part: text for part, text in change.values.items() if part in ("name", "kind", *VALUES)}
    facts = [fact.model_copy(update={"text": text}) for fact in entry.facts
             if (text := change.facts.get(fact.text, fact.text).strip())]
    return entry.model_copy(update={**values, "facts": facts, "hidden": change.hidden})

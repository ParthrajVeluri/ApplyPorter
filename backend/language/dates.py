"""Reading dates as people write them, in many languages. What a text leaves open stays open:
01/05/2027 can be January or May, so it gives only the year.
"""
from datetime import date
from functools import cache

from babel import Locale

from backend.language.labels import LABELS
from backend.language.text import phrase, words

LANGUAGES = ("en", "es", "fr", "de", "it", "pt", "nl", "pl", "sv", "da", "tr", "nb", "fi", "cs", "hu", "ro", "el", "uk", "ru")


@cache
def months():
    """The names of the months in the languages that are common in resumes."""
    names = {}
    for language in LANGUAGES:
        locale = Locale(language)
        for context in ("format", "stand-alone"):
            for width in ("wide", "abbreviated"):
                for number, name in locale.months[context][width].items():
                    names.setdefault(name.casefold().strip("."), number)
    names["sept"] = 9
    return names


def is_now(text):
    """Whether a date says that something goes on, such as "Present"."""
    return any(phrase(word) == phrase(text) for word in LABELS["now"])


def date_words(text, entry):
    """The words of a date, with "2019年3月", "20190301" and, in an entry, "03/19" and "Mar '19" in parts."""
    parts = []
    for word in words(text or ""):
        if any(ord(c) > 0x2E80 for c in word):  # no spaces between the parts
            parts += "".join(c if c.isdecimal() else " " for c in word).split()
        elif word.isdecimal() and len(word) == 8 and word[:2] in ("19", "20"):
            parts += [word[:4], word[4:6], word[6:]]
        else:
            parts.append(word)
    short = [i for i, w in enumerate(parts) if w.isdecimal() and len(w) == 2]
    if entry and len(parts) == 2 and short and short[-1] == 1 and (parts[0] in months() or parts[0].isdecimal() and 1 <= int(parts[0]) <= 12):
        # Jobs and schools always have a year, so the second part is one. It cannot be far ahead.
        year = 2000 + int(parts[1])
        parts[1] = str(year if year <= date.today().year + 10 else year - 100)
    return parts


def read_date(text, entry=False):
    """(year, month, day) of a date as written, with None for what it does not say.
    entry: it is from a job or school, so it has a year, even if that is short."""
    parts = date_words(text, entry)
    years = [w for w in parts if w.isdecimal() and len(w) == 4 and 1900 <= int(w) <= 2100]
    if len(years) != 1:
        return None, None, None
    named = {months()[w] for w in parts if w in months()}
    numbers = [int(w) for w in parts if w.isdecimal() and len(w) <= 2]
    year = int(years[0])
    if len(named) == 1 and len(numbers) <= 1:
        return year, *named, numbers[0] if numbers and 1 <= numbers[0] <= 31 else None
    if named or len(numbers) > 2:
        return year, None, None
    if len(numbers) == 1 and 1 <= numbers[0] <= 12:
        return year, numbers[0], None
    if len(numbers) == 2:
        first, second = numbers
        if parts[0] == years[0]:  # 2024-05-01
            month, day = first, second
        elif "." in text or first > 12:  # 01.05.2024
            month, day = second, first
        elif second > 12:
            month, day = first, second
        else:
            return year, None, None  # 01/05/2024 can be January or May
        return (year, month, day) if 1 <= month <= 12 and 1 <= day <= 31 else (year, None, None)
    return year, None, None


def as_date(field, text, part=None):
    """A date in the form that the field needs, or None if the resume does not say enough.
    part is "month" or "year" if the field asks for no more than that.
    Entries of a section can get less than a whole date, such as 2018. dates.js then says what is missing."""
    year, month, day = read_date(text, entry=True) if field.section else read_date(text)
    if not year:
        return None
    if part == "month":
        if not month:
            return None
        if field.options:
            return next((o for o in field.options if months().get(phrase(o).strip()) == month or
                         phrase(o).strip().lstrip("0") == str(month)), None)
        return f"{month:02d}"
    if part == "year" or field.kind in ("year", "number"):
        return str(year) if not field.options or str(year) in field.options else None
    if field.kind in ("date", "month"):
        known = [f"{year}", *([f"{month:02d}"] if month else []), *([f"{day:02d}"] if month and day and field.kind == "date" else [])]
        # In a job or school, a part of the date helps too: the page may have a box for each part.
        return "-".join(known) if field.section or len(known) == (3 if field.kind == "date" else 2) else None
    return None if field.options else text


def date_in(answer, kind, texts):
    """Whether one of the texts gives this date in full. 01/05/2027 does not, as it can be two days."""
    for text in texts:
        year, month, day = read_date(text)
        found = {"year": year and f"{year}", "month": month and f"{year}-{month:02d}"}.get(kind, day and f"{year}-{month:02d}-{day:02d}")
        if found == answer:
            return True
    return False

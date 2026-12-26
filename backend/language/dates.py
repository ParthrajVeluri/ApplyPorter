"""Reading dates as people write them. What a text leaves open stays open:
01/05/2027 can be January or May, so it gives only the year.
"""
from datetime import date
from functools import cache

from babel import Locale

from backend.language.labels import LABELS
from backend.language.text import is_one_of, phrase, words


@cache
def months():
    """{name of a month, long or short: its number}."""
    names = {name.casefold(): number for width in ("wide", "abbreviated")
             for number, name in Locale("en").months["format"][width].items()}
    return names | {"sept": 9}


def is_now(text):
    """Whether a date says that something goes on, such as "Present"."""
    return is_one_of(text, LABELS["now"])


def date_words(text, entry):
    """The words of a date, with "20190301" and, in an entry, "03/19" and "Mar '19" in parts."""
    parts = []
    for word in words(text or ""):
        if word.isdecimal() and len(word) == 8 and word[:2] in ("19", "20"):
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
    match [*named], numbers:
        case [month], []:
            return year, month, None
        case [month], [day]:
            return year, month, day if 1 <= day <= 31 else None
        case [], [month] if 1 <= month <= 12:
            return year, month, None
        case [], [first, second] if parts[0] == years[0] or first > 12 or second > 12 or "." in text:
            day_first = parts[0] != years[0] and ("." in text or first > 12)  # 01.05.2024, but not 2024-05-01
            month, day = (second, first) if day_first else (first, second)
            if 1 <= month <= 12 and 1 <= day <= 31:
                return year, month, day
    return year, None, None  # also for 01/05/2024, which can be January or May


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

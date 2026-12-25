"""Finds sentences of a draft that may be made up. It costs nothing and sends nothing.

It misses many wrong claims that have no wrong number or name, so an unmarked draft is not
proven to be right. Its quality is measured with tests/data/claims.json.
"""
from backend.language import similar
from backend.language.labels import WORDS
from backend.language.text import mentions, phrase, words
from backend.profile.profile_lines import cited

# ---------- Names ----------


def known_word(word, known):
    """Whether a word is known, also with or without a short ending, such as a plural."""
    return word in known or f"{word}s" in known or any(word[:-n] in known for n in (1, 2) if len(word) - n >= 3) or (
        len(word) >= 3 and any(k.endswith(word) for k in known))  # "API" in "FastAPI"


def unknown_name(name, known):
    """Whether a name has a word that is in none of the sources. Lower-case words are
    skipped, because the model also lists ordinary words as names."""
    return any(not known_word(part, known) for word in name.split() if not word.islower() for part in words(word))


def names_in(text):
    """The words of a sentence that look like names: a capital inside, or at the start of a word
    that does not begin the sentence."""
    found = [w.strip(".,;:!?()[]“”\"'’…") for w in text.split()]
    inside = [w for w in found if any(c.isupper() for c in w[1:])]
    if len({*words(text)} & {*WORDS["german"]}) >= 3:  # it writes every noun with a capital
        return inside
    return inside + [w for w in found[1:] if w[:1].isupper() and len(words(w)[:1] and words(w)[0]) > 1 and w not in inside]


# ---------- Numbers ----------


def numbers_in(text):
    """The numbers in a text, whole: "5000" for 5,000 and "3.5" for 3,5."""
    found = []
    for word in "".join(" " if c in "/-–—" else c for c in text).split():
        parts = "".join(c if c.isalnum() else "." if c in ".,'’" else " " for c in word).strip(". ").split(".")
        if len(parts) > 1 and all(p.isdecimal() and len(p) <= 3 for p in parts):
            found.append(("" if all(len(p) == 3 for p in parts[1:]) else ".").join(parts))
        else:
            found += [w for w in words(word) if any(c.isdigit() for c in w)]
    return found


def amounts_in(text):
    """Amounts in words, such as "ten years" or "doubled"."""
    text = phrase(text)
    return [w for w in WORDS["amounts"] if phrase(w) in text] + [
        f"{n} {u}" for n in WORDS["number_words"] for u in WORDS["units"] if f" {n} {u} " in text]


# ---------- The warnings ----------

FAR = 0.2  # a sentence that is less close to its sources than this is not about the same thing


def closeness_to_sources(found, lines):
    """How close each sentence is to the lines it cites, or None if that is not known."""
    if not similar.load():
        return [None] * len(found)
    scores = []
    for text, references in found:
        keys = cited(lines, references or [])
        rows = similar.closeness([text], [f"{lines[k][0].rpartition('.')[2]}: {lines[k][1]}" for k in keys])
        scores.append(max(rows[0]) if rows else None)
    return scores


class Sources:
    """What a draft may be based on, in the forms in which the checks need it."""

    def __init__(self, field, lines, posting):
        """lines: those of the profile. posting: the text of the job page."""
        profile = " ".join(f"{name} {value}" for name, value in lines.values())
        page = f"{field.label} {posting}"
        first = [line for line in posting.splitlines() if line.strip()][:2]  # usually name the job and the company
        self.lines = lines
        self.stated = phrase(f"{field.label} {profile}")
        self.words, self.numbers = set(words(profile)), set(numbers_in(profile))
        self.page_words, self.page_numbers = set(words(page)), set(numbers_in(page))
        self.title_words = set(words(f"{field.label} {' '.join(first)}"))


def draft_warnings(field, found, names, lines, posting):
    """For each sentence: why it may be made up, or an empty string. Nothing is sent anywhere.

    found  the sentences, each with the lines that the model gave for it
    names  the names that the model says it used
    """
    sources = Sources(field, lines, posting)
    return [warning_for(text, references, names, near, sources)
            for (text, references), near in zip(found, closeness_to_sources(found, lines))]


def warning_for(text, references, names, near, sources):
    """Why one sentence may be made up, or an empty string. near: how close it is to its lines."""
    if phrase(text) in sources.stated:  # the user confirmed it, or wrote it
        return ""
    keys = cited(sources.lines, references or [])
    # What the job page says may be part of a plan, but not of the applicant's past.
    past = bool(keys) and not mentions(text, WORDS["plans"])

    for number in numbers_in(text):
        if number not in sources.numbers and (past or number not in sources.page_numbers):
            return f"“{number}” is not in your resume or facts"
    for amount in amounts_in(text) if past else []:
        if phrase(amount) not in sources.stated:
            return f"“{amount}” is not in your resume or facts"

    used = [*dict.fromkeys([*names_in(text), *(n for n in names if phrase(n) in phrase(text))])]
    for name in used:
        if unknown_name(name, sources.words | sources.page_words):
            return f"“{name}” is not in your resume, your facts or the job description"
    for name in used if past else []:
        if unknown_name(name, sources.words | sources.title_words):
            return f"“{name}” is in the job description, but not in your resume or facts"

    given = phrase(" ".join(f"{sources.lines[k][0]} {sources.lines[k][1]}" for k in keys))
    for word in WORDS["leading"] if past else []:
        if phrase(word) in phrase(text) and phrase(word) not in given:
            return f"“{word}”: the lines given for this do not say so"
    for word in WORDS["motive"]:
        if phrase(word) in phrase(text) and phrase(word) not in sources.stated:
            return f"“{word}”: your resume and facts do not state this feeling or motive"

    if not keys and not says_nothing_personal(references):
        return "No line of your resume or facts was given for this"
    if keys and near is not None and near < FAR:
        return "The lines given for this seem to be about something else"
    return ""


def says_nothing_personal(references):
    """Whether the model marked a sentence as not being about the applicant, with [-] or [none]."""
    return references is not None and all(r.strip() in "-–" or r.strip().lower() == "none" for r in references)

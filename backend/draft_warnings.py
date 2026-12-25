"""Finds sentences of a draft that may be made up. It costs nothing and sends nothing.

It misses many wrong claims that have no wrong number or name, so an unmarked draft is not
proven to be right. Its quality is measured with tests/data/claims.json.
"""
from backend import similar
from backend.labels import WORDS
from backend.profile_lines import cited
from backend.text import mentions, phrase, words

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


def draft_warnings(field, found, names, lines, posting):
    """For each sentence: why it may be made up, or an empty string. Nothing is sent anywhere."""
    profile = set(words(" ".join(f"{a} {b}" for a, b in lines.values())))
    page = set(words(f"{field.label} {posting}"))
    known = set(numbers_in(" ".join(f"{a} {b}" for a, b in lines.values())))
    asked = set(numbers_in(f"{field.label} {posting}"))
    first = [line for line in posting.splitlines() if line.strip()][:2]  # usually name the job and the company
    title = set(words(f"{field.label} {' '.join(first)}"))
    stated = phrase(f"{field.label} {' '.join(f'{a} {b}' for a, b in lines.values())}")
    personal = [bool(cited(lines, references or [])) for _, references in found]
    near = closeness_to_sources(found, lines)
    warnings = []
    for i, (text, references) in enumerate(found):
        named = [n for n in dict.fromkeys([*names_in(text), *(n for n in names if phrase(n) in phrase(text))])]
        nothing = references is not None and not personal[i] and all(r.strip() in "-–" or r.strip().lower() == "none" for r in references)
        motives = [w for w in WORDS["motive"] if phrase(w) in phrase(text) and phrase(w) not in stated]
        # What the job page says may be part of a plan, but not of the applicant's past.
        past = personal[i] and not mentions(text, WORDS["plans"])
        mine = phrase(" ".join(f"{lines[k][0]} {lines[k][1]}" for k in cited(lines, references or [])))
        leading = [w for w in WORDS["leading"] if past and phrase(w) in phrase(text) and phrase(w) not in mine]
        warning = ""
        if phrase(text) in stated:  # the user confirmed it, or wrote it
            pass
        elif wrong := [n for n in numbers_in(text) if n not in known and (n not in asked or past)] or [
                a for a in amounts_in(text) if past and phrase(a) not in stated]:
            warning = f"“{wrong[0]}” is not in your resume or facts"
        elif wrong := [n for n in named if unknown_name(n, profile | page)]:
            warning = f"“{wrong[0]}” is not in your resume, your facts or the job description"
        elif wrong := [n for n in named if past and unknown_name(n, profile | title)]:
            warning = f"“{wrong[0]}” is in the job description, but not in your resume or facts"
        elif leading:
            warning = f"“{leading[0]}”: the lines given for this do not say so"
        elif motives:
            warning = f"“{motives[0]}”: your resume and facts do not state this feeling or motive"
        elif not nothing and not personal[i]:
            warning = "No line of your resume or facts was given for this"
        elif personal[i] and near[i] is not None and near[i] < FAR:
            warning = "The lines given for this seem to be about something else"
        warnings.append(warning)
    return warnings

"""Checks one statement of a tailored resume against the lines it is based on. Stricter than the
warnings for drafts: a statement with a problem is not used.

It does not find every false claim: "Wrote the curriculum" is close to "Taught mathematics". So the
user sees the lines next to every statement, and must never be told that a statement is correct.
"""
from nltk.stem.snowball import SnowballStemmer

from backend.drafting.draft_warnings import amounts_in, known_word, names_in, numbers_in, unknown_name
from backend.language import similar
from backend.language.labels import WORDS
from backend.language.text import mentions, phrase, words

SAME = 0.5  # a wording that is less close to its lines says something else; closer ones may do so too
SHORT = 4  # shorter words from the job description are not checked, as they are mostly "and" or "with"
stem = SnowballStemmer("english").stem  # "evaluating" and "evaluated" are the same word


class Known:
    """Everything the user said about themselves, and the job, ready for the checks."""

    def __init__(self, texts, posting="", missing=()):
        """texts: what the user said. missing: what the job asks for and the user does not show."""
        self.words = set(words(" ".join(texts)))
        self.stems = {stem(word) for word in self.words}
        self.job_words = set(words(posting))
        self.missing = list(missing)

    def plus(self, texts):
        """The same with more texts of the user."""
        more = Known(texts, missing=self.missing)
        more.words |= self.words
        more.stems |= self.stems
        more.job_words = self.job_words
        return more

    def has(self, word):
        """Whether the user used this word, also in another form or as the start of a longer one:
        "Hugging Face" is "HuggingFace"."""
        return known_word(word, self.words) or stem(word) in self.stems or (
            len(word) > SHORT and any(known.startswith(word) for known in self.words))

    def has_name(self, name):
        """The same for a name, also with other dots: "M.Sc." is "MSc"."""
        return all(self.has(word) for word in words(name)) or self.has("".join(words(name)))


def without_long_forms(text, known):
    """The text without the long form of a short one that the user has: "Machine Learning (ML)"
    becomes "(ML)". Writing out a short form adds no claim."""
    parts = text.split()
    for i, part in reversed(list(enumerate(parts))):
        short = part.strip("(),.;:")
        if not (part.startswith("(") and short.isupper() and len(short) > 1 and known.has(short.casefold())):
            continue
        long, start = "", i
        while start and len(long) < len(short):  # the words before it, until their first letters are enough
            start -= 1
            long = "".join(word[0] for word in words(parts[start])) + long
        if long == short.casefold():
            del parts[start:i]
    return " ".join(parts)


def claim_problem(text, given, known):
    """Why a statement may say more than its lines, or an empty string.

    given  the texts of the lines that it is based on
    """
    text = without_long_forms(text, known)
    source = phrase(" ".join(given))
    allowed = {n for line in given for n in numbers_in(line)}
    for number in numbers_in(text):
        if number not in allowed:
            return f"“{number}” is not in the lines it is based on"
    for amount in amounts_in(text):
        if phrase(amount) not in source:
            return f"“{amount}” is not in the lines it is based on"
    for name in names_in(text):
        if unknown_name(name, known.words) and not known.has_name(name):
            return f"“{name}” is not in what you said about this"
    said = {stem(word) for word in source.split()}
    for word in [*WORDS["leading"], *WORDS["motive"]]:
        if phrase(word) in phrase(text) and phrase(word) not in source and stem(word) not in said:
            return f"“{word}” is not in the lines it is based on"
    for item in known.missing:
        if mentions(text, [item]):
            return f"The job asks for “{item}”, but nothing you said shows it"
    near = similar.closeness([text], [*given, " ".join(given)]) if given else None
    if near and max(near[0]) < SAME:
        return "It seems to say something else than its lines"
    return ""


def claim_doubt(text, known):
    """What the user should look at in a statement that is used: words that only the job description has.
    Most are ordinary, such as "building", but no word list can tell."""
    found = [word for word in words(without_long_forms(text, known))
             if len(word) > SHORT and word in known.job_words and not known.has(word) and word not in WORDS["linking"]]
    return f"From the job description, so check that it is true: {', '.join(f'“{w}”' for w in dict.fromkeys(found))}" if found else ""

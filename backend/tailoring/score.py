"""How well a resume does with the software of employers, as far as that can be known from outside.

It adds up the terms of the job. A required term counts more than a plus, and one that a statement
proves counts more than one that is only listed. Repeating a term gains nothing. This steers the
writing. It is not the score of any employer's system, and the user is told so.
"""
import re
from functools import lru_cache

from nltk.stem.snowball import SnowballStemmer
from pydantic import BaseModel

from backend.language.text import phrase, words

STEMMER = SnowballStemmer("english")
MUST, NICE = 3, 1
PROVEN, LISTED = 1.0, 0.5  # in a statement, or only in the skills
OTHER_FORM = 0.7  # "testing pumps" for "test pumps"


class Term(BaseModel):
    """Something the job asks for."""
    text: str
    must: bool
    skill: bool  # whether it can stand in a list of skills
    state: str  # "shown": the profile names it; "follows": certain from the lines; "missing"
    lines: list[str] = []


@lru_cache(20_000)
def stem(word):
    """A word without its ending: "evaluating" and "evaluated" are the same word."""
    return STEMMER.stem(word)


@lru_cache(5_000)
def tokens(text):
    """The words of a text as they are written, because capitals show what is a short form."""
    return words(text, as_written=True)


def forget():
    """Empty what this file remembers to be fast. The user's texts must not stay on the server after a request."""
    for remembered in (stem, tokens, found_in):
        remembered.cache_clear()


def forms(term):
    """The ways to write a term: "Machine Learning (ML)" is also "Machine Learning" and "ML"."""
    long, bracket, short = term.partition("(")
    return [part for part in (term, long, short.rstrip(") ") if bracket else "") if words(part)]


def spelled(short, parts):
    """How many words at the start of parts spell out a short form: 2 for "ML" and "machine learning". 0 if none do."""
    letters = short[:-1] if short.endswith("s") else short
    first = parts[:len(letters)]
    fits = letters.isupper() and len(letters) > 1 and all(len(w) > 2 for w in first) and "".join(w[0] for w in first).upper() == letters
    return len(letters) if fits else 0


def matches(term, text, least=2):
    """Whether a text starts with a term, both as lists of words. Endings do not count, nor whether something is written
    out: "LLMs" is "large language models". least is how many letters a short form must have for that."""
    if not term:
        return True
    if not text:
        return False
    if stem(term[0]) == stem(text[0]) and matches(term[1:], text[1:], least):
        return True
    if (used := spelled(term[0], text)) >= least and matches(term[1:], text[used:], least):
        return True
    return (used := spelled(text[0], term)) >= least and matches(term[used:], text[1:], least)


@lru_cache(20_000)
def found_in(term, text, least=2):
    """1 if a text has the term word for word, OTHER_FORM if in another form, else 0."""
    if any(phrase(form) in phrase(text) for form in forms(term)):
        return 1
    asked = tokens(term)
    for part in re.split(r"[^\w\s+#]\s", text):  # not across a comma or colon: "Provider: American" is no "PA"
        given = tokens(part)
        if any(matches(asked, given[i:], least) for i in range(len(given))):
            return OTHER_FORM
    return 0


def best(term, texts):
    """How well the best of these texts has a term, from 0 to 1."""
    return max((found_in(term.text, text) for text in texts), default=0)


def value_of(term, points, rest):
    """What a term adds: from 0 to its weight."""
    proven, listed = best(term, points) * PROVEN, best(term, rest) * LISTED
    if term.skill and proven and not listed:  # a skill should be in the list too
        proven *= 0.9
    return (MUST if term.must else NICE) * max(proven, listed)


def reachable(terms):
    """The terms that the user can truthfully use."""
    return [term for term in terms if term.state != "missing"]


def score(terms, points, rest):
    """How much of what the user could reach a resume has, from 0 to 1.

    points  the statements
    rest    the skills
    """
    most = sum(MUST if term.must else NICE for term in reachable(terms))
    return sum(value_of(term, points, rest) for term in reachable(terms)) / most if most else 1.0


def coverage(terms, points, rest):
    """Where each term stands in a resume: "proven" by a statement, only "listed", or ""."""
    return ["proven" if best(term, points) else "listed" if best(term, rest) else "" for term in terms]


def in_order(points, terms):
    """The positions of the statements by what each adds to those before it, the most useful first."""
    left, order, proven = list(range(len(points))), [], set()
    finds = [{i for i, term in enumerate(terms) if term.state != "missing" and found_in(term.text, text)} for text in points]
    while left:
        best = max(left, key=lambda n: (sum(MUST if terms[i].must else NICE for i in finds[n] - proven), -n))
        order.append(best)
        proven |= finds[best]
        left.remove(best)
    return order

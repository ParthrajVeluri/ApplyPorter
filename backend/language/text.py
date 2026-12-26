"""Comparing texts by their words. Used by nearly every other file."""
import re


def words(text, as_written=False):
    """The words of a text without punctuation, in lower case unless as_written. "C++" and "C#" stay whole, as they
    are not "C"."""
    found = re.findall(r"\b[^\W\d_](?:\+\+|#)(?!\w)|\w+", text if as_written else text.casefold())
    return [word for word in found if word.rstrip("+#").isalnum()]


def phrase(text):
    """A text as lower-case words with a space around each, so that " word " in phrase(text) finds
    whole words only."""
    return f" {' '.join(words(text))} "


def squeeze(text):
    """A text without spaces, punctuation and capitals: "Chat App" is "ChatApp"."""
    return "".join(words(text))


def is_one_of(text, phrases):
    """Whether a text has the same words as one of the phrases."""
    return phrase(text) in map(phrase, phrases)


def mentions(text, phrases):
    """Whether a text contains one of the phrases, as whole words."""
    text = phrase(text)
    return any(phrase(p) in text for p in phrases)


def strings(value, path=""):
    """Every text in nested lists and dictionaries, as (where it is, text)."""
    if isinstance(value, dict):
        for key, item in value.items():
            yield from strings(item, f"{path}.{key}" if path else key)
    elif isinstance(value, list):
        for i, item in enumerate(value):
            yield from strings(item, f"{path}[{i}]")
    elif isinstance(value, str):
        yield path, value

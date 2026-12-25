"""Comparing texts by their words, in any language. Used by nearly every other file."""
from nltk.tokenize import wordpunct_tokenize


def words(text):
    """Lower-case words of a text in any language, without punctuation."""
    return [t for t in wordpunct_tokenize(text.casefold()) if t.isalnum()]


def phrase(text):
    """A text as lower-case words with a space around each, so that " word " in phrase(text) finds
    whole words only."""
    return f" {' '.join(words(text))} "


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

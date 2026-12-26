"""ApplyPorter works in English only. Text in another language is refused before a model sees it.

For forms this also protects the user: the word lists are English, so a question such as "Género"
would not be recognized as self-identification.
"""
from functools import cache

from backend.settings import AppError

SURE = 0.9  # of 1500 job descriptions, only those in Japanese and Korean were above this
ENOUGH = 150  # characters; shorter texts can be names and places only


@cache
def detector():
    """The library that tells languages apart. It loads its table once, in less than a second."""
    from py3langid.langid import MODEL_FILE, LanguageIdentifier
    return LanguageIdentifier.from_model_file(MODEL_FILE, norm_probs=True)


def is_foreign(text, enough=ENOUGH):
    """Whether a text is clearly not English. Names and addresses from other countries do no harm."""
    if len(text.strip()) < enough:
        return False
    language, sure = detector().classify(text[:20_000])
    return language != "en" and sure >= SURE


def check_english(text, what, enough=ENOUGH):
    """Stop with a message if a text is clearly not English. what: such as "resume"."""
    if is_foreign(text, enough):
        raise AppError(f"ApplyPorter works in English only, and this {what} seems to be in another language.")

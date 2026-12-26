"""Finds lines of the user's files that no model may see."""
from backend.filling.self_id import self_id_kind
from backend.language.labels import WORDS
from backend.language.text import phrase, words
from backend.profile.learning import NEVER, sort_question


def is_private(line):
    """Whether a line is of a kind that no model may see, such as "Gender: woman" or
    "Password: ...". It finds labelled lines and known wordings, not everything."""
    label, colon, _ = line.partition(":")
    if self_id_kind(line):
        return True
    if phrase(label) in map(phrase, WORDS["column"]):  # such as "Year: 2028" in a table
        return False
    return bool(colon) and 0 < len(words(label)) <= 8 and (
        sort_question(label)[0] in ("self_identification", *NEVER))

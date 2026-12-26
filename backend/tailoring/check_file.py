"""Reads a finished resume back, the way an employer's system does, and finds what got lost."""
from backend.language.text import words


def lost_values(pages, values):
    """The values, such as a job title or a date, that the text of the file does not have. Spaces do
    not count, because a line may end anywhere."""
    text = "".join(words("\n".join(pages)))
    return [value for value in values if "".join(words(value)) not in text]

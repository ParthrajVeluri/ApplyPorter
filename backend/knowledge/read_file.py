"""Turns one file of the reference folder into entries: jobs, projects, courses and so on, each with
what the file says about it. Nothing is kept here; the portal saves the result in the user's folder.

Lines that look private never reach the model. What the model returns is compared with the file:
an entry or statement that the file does not support is dropped.
"""
from pydantic import BaseModel

from backend.ai import model
from backend.ai.costs import LimitReached
from backend.ai.prompts import KNOWLEDGE_PROMPT
from backend.ai.replies import FoundEntry, Knowledge
from backend.drafting.draft_warnings import numbers_in
from backend.language.english import check_english
from backend.language.text import phrase, words
from backend.profile.resume_reader import CELLS
from backend.knowledge.private import is_private

PART = 12_000  # characters of a file that the model reads at once
SUPPORTED = 0.85  # the part of the words of a statement that its file must have
VALUES = ("role", "where", "start_date", "end_date", "link")  # the parts of an entry that hold one text


class Statement(BaseModel):
    """Something that a file says about the user."""
    text: str
    source: str = ""  # the file, and the page or line


class Entry(BaseModel):
    """A job, project, school and so on, with everything that is known about it."""
    kind: str
    name: str
    also: list[str] = []  # other names in other files
    role: str = ""
    where: str = ""
    start_date: str = ""
    end_date: str = ""
    link: str = ""
    skills: list[str] = []
    facts: list[Statement] = []
    files: list[str] = []


class ReadFile(BaseModel):
    """What was found in one file."""
    entries: list[Entry]
    other: list[Statement]
    private: int  # lines that were left out before the model saw the text
    unread: bool  # whether the end was left out, because the file is very long


def without_private(pages):
    """(the pages without lines and cells that no model may see, how many were left out)."""
    left_out, kept = 0, []
    for page in pages:
        lines = []
        for line in page.splitlines():
            cells = line.split(CELLS)
            fine = [cell for cell in cells if not is_private(cell.strip())]
            left_out += len(cells) - len(fine)
            lines.append(CELLS.join(fine))
        kept.append(lines)
    return kept, left_out


def parts_of(pages):
    """The text in parts that the model can read at once. A part ends after a line."""
    parts, size = [[]], 0
    for line in (line.rstrip() for page in pages for line in page):
        if size + len(line) > PART and parts[-1]:
            parts.append([])
            size = 0
        parts[-1].append(line[:PART])
        size += len(line) + 1
    return [text for part in parts if words(text := "\n".join(part))]


def read_file(name, pages, person):
    """Everything that a file says about the user. person: their name, as files also name others."""
    pages, private = without_private(pages)
    source = Source(name, pages)
    parts = parts_of(pages)
    check_english("\n".join(parts), "file")
    entries, other, unread = [], [], False
    for part in parts:
        try:
            found = model.chat(KNOWLEDGE_PROMPT, f"The person: {person or 'not known'}\n\nTEXT OF THE FILE {name}\n{part}",
                               Knowledge, int(len(part.encode()) / 2.5) + 800)
        except LimitReached:
            unread = True
            break
        entries += [entry for e in found.entries if (entry := checked(e, source))]
        # What is said about an entry whose name the file does not have, such as "Unknown", is still kept.
        nameless = [text for e in found.entries if not source.has(e.name) for text in e.facts]
        other += source.statements([*found.other, *nameless])
    return ReadFile(entries=entries, other=other, private=private, unread=unread)


class Source:
    """The text of a file, to check what the model found in it."""

    def __init__(self, name, pages):
        """pages: lists of lines."""
        self.name = name
        self.lines = [(number, line, set(words(line))) for number, page in enumerate(pages, 1) for line in page]
        self.pages = len(pages)
        self.text = phrase(" ".join(line for page in pages for line in page))
        self.words, self.numbers = set(self.text.split()), set(numbers_in(self.text)) | set(
            numbers_in(" ".join(line for page in pages for line in page)))

    def has(self, text):
        """Whether every word of a short value, such as a name, is in the file."""
        return bool(words(text)) and set(words(text)) <= self.words

    def supports(self, text):
        """Whether a statement is made of the file's words, with no other number."""
        found = words(text)
        return bool(found) and sum(w in self.words for w in found) >= SUPPORTED * len(found) and (
            set(numbers_in(text)) <= self.numbers)

    def statements(self, texts):
        """The texts that the file supports, each with its place."""
        return [Statement(text=t.strip(), source=self.place(t)) for t in dict.fromkeys(texts) if self.supports(t)]

    def place(self, text):
        """The file with the page or line that has most of these words."""
        asked = set(words(text))
        best = max(range(len(self.lines)), key=lambda i: len(asked & self.lines[i][2]), default=None)
        if best is None:
            return self.name
        return f"{self.name}, page {self.lines[best][0]}" if self.pages > 1 else f"{self.name}, line {best + 1}"


def checked(found: FoundEntry, source):
    """An entry with only what the file says, or None if even its name is not there."""
    if not source.has(found.name):
        return None
    values = {part: text if (text := (getattr(found, part) or "").strip()) and source.has(text) else ""
              for part in VALUES}
    return Entry(kind=found.kind, name=found.name.strip(), **values, files=[source.name],
                 skills=[s for s in dict.fromkeys(map(str.strip, found.skills)) if source.has(s)],
                 facts=source.statements(found.facts))

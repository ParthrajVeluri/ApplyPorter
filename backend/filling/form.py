"""The things that the server works with: a form's fields, the user's profile and the answers.

Requests of the extension arrive in these shapes, and the replies leave in them.
"""
from typing import Literal

from pydantic import BaseModel, ConfigDict

CHOICES = {"choice", "choices", "checkbox"}  # one option, several options, a single box
WRITTEN = {"text", "textarea"}


# ---------- What the extension sends ----------


class Fact(BaseModel):
    """Something the user told ApplyPorter about themselves. See docs/data-and-privacy.md."""
    model_config = ConfigDict(extra="allow")  # keep anything a later version or the user adds
    topic: str
    value: str
    id: str | None = None
    source: Literal["typed", "learned"] = "typed"
    questions: list[str] = []  # wordings of the question that this answers in any form
    values: list[str] = []  # the separate answers, if there were several
    updated: str | None = None
    previous: dict | None = None  # what it was before the last learned change
    private: bool | None = None  # None: not checked yet, so treated as private
    kind: str | None = None  # a key of SELF_ID if it is self-identification: always private
    maybe_private: bool = False  # it only resembles self-identification
    last_used: str | None = None  # when it last filled in a field
    labels: list[str] = []  # for private facts: what the answer means, from SELF_ID
    field: str | None = None  # "name", "email" or "tel" if it answers such a field

    @property
    def source_text(self):
        """How the user reads that an answer is based on this fact."""
        return f"Extra fact: {self.topic}: {self.value}"

    def answers(self):
        """The answer, or each of them if there are several."""
        return self.values or [self.value]


class SavedDraft(BaseModel):
    """A draft that the user reviewed for an earlier application."""
    question: str
    text: str


class Profile(BaseModel):
    """What is known about the user. It comes with each request and is not kept."""
    resume: dict
    facts: list[Fact] = []
    drafts: list[SavedDraft] = []
    letter: str = ""  # the cover letter that the user reviewed for this job
    decline: bool = True  # choose "prefer not to answer" where the user saved no answer


class Field(BaseModel):
    """One question of a form."""
    id: str
    label: str
    kind: str  # a kind from CHOICES or WRITTEN, or email, tel, url, number, date, month, year, search, file
    options: list[str] = []
    required: bool = False
    max_length: int | None = None
    field: str | None = None  # "name", "email" or "tel" if the page marks it as the user's own
    wanted: list[str] = []  # an answer already found, to be matched with new options
    autocomplete: str | None = None  # what the page says the browser may fill in here
    group: str = ""  # the heading of the box that the field is in
    section: str = ""  # for a field in an added block: the heading, such as "Work Experience"
    row: int = 0  # and which entry of the resume the block is for


# ---------- What it gets back ----------


class Sentence(BaseModel):
    """A part of a draft, and what it is based on."""
    text: str  # with the space or line break after it, so that all parts together are the draft
    sources: list[str] = []
    warning: str = ""  # why it may be made up


class Answer(BaseModel):
    """What to do with one field."""
    id: str
    status: Literal["fill", "attach", "draft", "blank"]
    values: list[str] = []  # for "attach": ["letter"] if it is the cover letter
    sources: list[str] = []  # the resume lines and facts it is based on
    reason: str = ""  # why it was left blank, or something to know about a draft
    sentences: list[Sentence] = []  # of a draft
    reused: bool = False  # a draft from an earlier application
    may_draft: bool = False  # left blank because of the cost or without a login; the user can ask for the draft
    fact: str | None = None  # id of the fact whose whole value this is
    used: list[str] = []  # ids of all facts it is based on
    # For learning: what the question is about, if that was found out: "fact", "demographic",
    # "consent", "opinion", "extra", "this_job" or "work_permission" with its country.
    category: str | None = None
    country: str | None = None


def blank(field, reason, category=None, may_draft=False):
    """No answer, with the reason that the user reads."""
    return Answer(id=field.id, status="blank", reason=reason, category=category, may_draft=may_draft)


def fill(field, values, source, fact=None, category="fact"):
    """An answer that goes into the form. source: where it comes from, as the user reads it."""
    return Answer(id=field.id, status="fill", values=values, sources=[source], category=category,
                  fact=fact and fact.id, used=[fact.id] if fact and fact.id else [])


# ---------- Reasons that the user sees ----------

UNKNOWN = "Not in your resume or extra facts"
OTHER_COUNTRY = "Your profile does not say this for the country asked about; an extra fact about it would help"
REMEMBERED = "Not in your resume; answer it once and it is remembered"
ONLY_YOU = {"consent": "Needs your own agreement", "signature": "You sign each application yourself",
            "secret": "Never filled in: passwords, payment details and identity numbers",
            "this_job": "Only you know this", "ai_use": "Asks about AI in your application, so answer it yourself"}
DECLINED = "No saved answer, so “prefer not to answer” was chosen"
ASK_ONCE = "Voluntary question about yourself; answer it once and it is remembered"

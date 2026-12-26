"""The forms in which the model has to reply.

Names, descriptions and docstrings in this file are sent to the model, so they are part of the
prompts: changing one can change answers and costs. Notes for people are therefore in comments.
Fields have no defaults on purpose, because the model must fill in every one.
"""
from typing import Annotated, ClassVar, Literal

from pydantic import BaseModel, Field
from pydantic.json_schema import SkipJsonSchema

from backend.language.labels import MEANINGS, SELF_ID
from backend.language.text import phrase, words


def about(description):
    """Describe a field of a reply. The model sees the description."""
    return Field(description=description)


# ---------- A resume ----------

Location = Annotated[str | None, about("place stated for this very entry, otherwise null")]
StartDate = Annotated[str | None, about("start of the period, as written; null if only one date")]
EndDate = Annotated[str | None, about("end of the period or the only date, as written")]
Highlights = Annotated[list[str], about("each statement about this entry, complete")]


class Contact(BaseModel):
    name: str | None
    email: str | None
    phone: str | None
    location: Annotated[str | None, about("where the person lives")]
    links: Annotated[list[str], about("websites and online profiles, not email")]


class Education(BaseModel):
    institution: str | None
    degree: Annotated[str | None, about("qualification only, without the subject")]
    field: Annotated[str | None, about("complete subject of study")]
    location: Location
    start_date: StartDate
    end_date: EndDate
    gpa: Annotated[str | None, about("grade or grade average")]
    courses: list[str]
    honors: Annotated[list[str], about("distinctions, including any remark in parentheses")]
    details: Annotated[list[str], about("statements that fit no other field here")]


class Experience(BaseModel):
    title: Annotated[str | None, about("role held")]
    company: Annotated[str | None, about("employer or organization")]
    location: Location
    start_date: StartDate
    end_date: EndDate
    highlights: Highlights


class Project(BaseModel):
    name: str | None
    technologies: list[str]
    link: str | None
    start_date: StartDate
    end_date: EndDate
    highlights: Highlights


class Certification(BaseModel):
    name: str
    issuer: str | None
    date: str | None


class OtherSection(BaseModel):
    title: str
    items: list[str]


class Resume(BaseModel):
    contact: Contact
    summary: Annotated[str | None, about("introduction in which the person describes themselves")]
    education: Annotated[list[Education], about("studies at a school or university only")]
    experience: Annotated[list[Experience], about("jobs and other work for an organization")]
    projects: list[Project]
    skills: Annotated[list[str], about("one skill per item")]
    certifications: list[Certification]
    other_sections: Annotated[list[OtherSection], about("only content not recorded above")]


# ---------- The knowledge base ----------


class FoundEntry(BaseModel):
    kind: Literal["job", "project", "education", "course", "certificate", "award", "volunteering",
                  "publication", "other"]
    name: Annotated[str, about("employer, school, or name of the project, course or award")]
    role: Annotated[str | None, about("job title, degree or part played")]
    where: Annotated[str | None, about("place or organization, if it is not the name")]
    start_date: StartDate
    end_date: EndDate
    link: str | None
    skills: Annotated[list[str], about("tools, methods and skills that the text names for it")]
    facts: Annotated[list[str], about("each statement about it, complete, in the words of the text")]


class Knowledge(BaseModel):
    entries: list[FoundEntry]
    other: Annotated[list[str], about("statements about the person that belong to no entry")]


# ---------- A resume and a cover letter for one job ----------
# Short lines of text again, because output costs five times as much as input.


class JobTerms(BaseModel):
    title: str
    terms: Annotated[list[str], about("must or nice|tool, field or task|term")]
    conditions: list[str]


class JobPlan(BaseModel):
    terms: Annotated[list[str], about("term|shown, follows or missing|lines")]
    conditions: Annotated[list[str], about("condition|met, unmet or unclear")]
    entries: Annotated[list[str], about("entry|number of points")]
    sections: list[Literal["experience", "projects", "education", "skills", "certifications", "other"]]


class Written(BaseModel):
    skills: Annotated[list[str], about("group: skill, skill")]
    points: Annotated[list[str], about("entry|lines|result, purpose, scale or none|point")]


class Repaired(BaseModel):
    points: Annotated[list[str], about("point or entry|lines|result, purpose, scale or none|new text")]


class Letter(BaseModel):
    letter: str


# ---------- Factual answers and drafts ----------
# Output costs five times as much as input, so the model answers in short lines of text. Python
# takes them apart, and a line in the wrong form is simply not used.


class Draft(BaseModel):
    id: Annotated[str, about("id of the question")]
    text: Annotated[str, about("the answer with [lines] after each sentence, or an empty string "
                               "if the profile offers nothing to base it on")]


NO_COUNTRY = ([], ["none"], ["null"], ["unknown"])


class ModelAnswers(BaseModel):
    cut_off_ok: ClassVar = True  # the entries before the end can be used, the last one is dropped
    opinion: Annotated[list[int], about("every text field that asks for a motivation, "
                                        "story, description or explanation")]
    work_permission: Annotated[list[str], about("id|country asked|country in the profile")]
    demographic: Annotated[list[int], about("gender, ethnicity, religion, disability, veteran "
                                            "status, age, sexual orientation")]
    consent: Annotated[list[int], about("agree, acknowledge, certify, subscribe")]
    extra: Annotated[list[int], about("text fields for any other information")]
    answers: Annotated[list[str], about("id|lines|answer")]
    drafts: list[Draft] = []
    names: list[str] = []
    cut_off: SkipJsonSchema[bool] = False  # not all kinds are known; set by model.py

    def category(self, field_id):
        """The kinds that need special care come first, if the model lists a field twice."""
        for kind in ("consent", "demographic", "extra", "opinion"):
            if int(field_id) in getattr(self, kind):
                return kind
        return "fact" if self.draft(field_id) is None else "opinion"

    def draft(self, field_id):
        """The draft for a field, "" if the profile has nothing for one, or None if it was not written."""
        return next((d.text for d in self.drafts if d.id.strip() == field_id), None)

    def countries(self, field_id):
        """[country asked about, country in the profile] for a field about the right to work, once for each time that
        the model lists it."""
        return [found for number, *found in (p.split("|") for p in self.work_permission) if number.strip() == field_id]

    def country(self, field_id):
        """The country that a field about the right to work asks about, "" if it is not known, or
        None for another field."""
        for asked, *_ in ([*found, ""] for found in self.countries(field_id)):
            return "" if words(asked) in NO_COUNTRY else asked.strip()
        return None

    def wrong_country(self, field_id):
        """Whether a field is about the right to work, but the profile speaks of another country.
        A permit for one country says nothing about another, which the model tends to overlook."""
        return any(len(found) != 2 or phrase(found[0]) != phrase(found[1]) or words(found[0]) in NO_COUNTRY
                   for found in self.countries(field_id))

    def proposal(self, field_id):
        """The cited lines and the answers for a field. A field with several answers has
        several lines of text."""
        lines, values = [], []
        for text in self.answers:
            parts = text.split("|", 2)
            if len(parts) == 3 and parts[0].strip() == field_id:
                lines += parts[1].replace(",", " ").split()
                values.append(parts[2].strip())
        return lines, [value for value in values if value]


class AnswersAndDrafts(ModelAnswers):
    """With drafts as the last part, so that a reply that was cut off still has the answers."""
    drafts: Annotated[list[Draft], about("one for each opinion field")]
    names: Annotated[list[str], about("companies, products, tools, schools, places and people "
                                      "named in the drafts")]


class Drafts(BaseModel):
    drafts: list[Draft]
    names: Annotated[list[str], about("companies, products, tools, schools, places and people "
                                      "named in the drafts")]


# ---------- What the options of self-identification questions mean ----------


class OptionLabel(BaseModel):
    option: Annotated[int, about("number of the option")]
    label: Annotated[Literal[tuple(MEANINGS)], about("what choosing this option says")]


class SelfIdQuestion(BaseModel):
    id: Annotated[str, about("id of the question")]
    kind: Annotated[Literal[tuple(SELF_ID)], about("what the question asks about")]
    options: list[OptionLabel]


class SelfIdQuestions(BaseModel):
    questions: list[SelfIdQuestion]

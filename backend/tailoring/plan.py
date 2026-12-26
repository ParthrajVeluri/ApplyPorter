"""The first step of a tailored resume: what the job asks for, what of it the user can show, and which
entries prove it best. The model proposes; Python decides what counts as shown.
"""
from dataclasses import dataclass, field

from pydantic import BaseModel

from backend.ai import model
from backend.ai.prompts import PLAN_PROMPT, TERMS_PROMPT
from backend.ai.replies import JobPlan, JobTerms
from backend.drafting.drafts import job_text
from backend.language.labels import WORDS
from backend.language.text import mentions, phrase, words
from backend.profile.profile_lines import cited
from backend.tailoring.score import Term, found_in
from backend.tailoring.sources import MAX_POSTING

SECTIONS = ("experience", "projects", "education", "skills", "certifications", "other")
MOST_POINTS = 6  # for one entry
MOST_TERMS = 35


class Condition(BaseModel):
    """Something the job demands that no wording can change, such as a degree or a work permit."""
    text: str
    state: str  # met, unmet or unclear


@dataclass
class Plan:
    """What the resume should show, and where."""
    title: str
    terms: list = field(default_factory=list)
    conditions: list = field(default_factory=list)
    points: dict = field(default_factory=dict)  # entry -> how many points, the best entry first
    sections: list = field(default_factory=list)


def ask_terms(job, posting):
    """What the job asks for: (title, [(must, skill, term)], conditions). The model does not see the
    user here, so that it reads the job as an employer means it."""
    reply = model.chat(TERMS_PROMPT, f"JOB PAGE\n{job_text(posting, MAX_POSTING)}", JobTerms, 900)
    terms = {}
    for item in reply.terms:
        need, kind, text = [*map(str.strip, item.split("|", 2)), "", ""][:3]
        if words(text) and len(words(text)) <= 6 and found_in(text, posting):
            terms.setdefault(phrase(text), (need == "must", kind in ("tool", "field"), text))
    asked = set(words(f"{job.title} {posting}"))
    title = reply.title.strip() if words(reply.title) and set(words(reply.title)) <= asked else job.title
    return title, list(terms.values())[:MOST_TERMS], [c.strip() for c in reply.conditions if words(c)]


class Asked(BaseModel):
    """What an earlier resume for the same job found on its page, so that the model need not read it for that again."""
    title: str
    terms: list[Term]
    conditions: list[Condition]


def ask_plan(shared, pool, job, posting, before=None):
    """Have the model plan the resume, and check what it says about the user. before: an Asked, or None."""
    title, asked, conditions = (before.title, [(t.must, t.skill, t.text) for t in before.terms], [c.text for c in before.conditions]
                                ) if before and before.terms else ask_terms(job, posting)
    question = "\n".join(["TERMS", *(f"T{i} {'must' if must else 'nice'}: {text}" for i, (must, _, text) in enumerate(asked, 1)),
                          "CONDITIONS", *(f"C{i} {text}" for i, text in enumerate(conditions, 1))])
    reply = model.chat(PLAN_PROMPT, question, JobPlan, 1200, shared=shared, effort="low")
    return Plan(title=title, terms=read_terms(asked, reply.terms, pool), conditions=read_conditions(conditions, reply.conditions),
                points=read_entries(reply.entries, pool), sections=[*dict.fromkeys([*reply.sections, *SECTIONS])])


def parts_of(found):
    """{"T1": ["shown", "R4"]} from "T1|shown|R4"."""
    return {item.partition("|")[0].strip(): [*map(str.strip, item.split("|")[1:]), "", ""] for item in found}


def read_terms(asked, found, pool):
    """The terms of the job, each with the lines that show it. A term counts as shown only if a line
    has its words; what the model takes from other words is marked for the user."""
    terms, said, lines_and_heads = [], parts_of(found), pool.lines | pool.heads()
    for i, (must, skill, text) in enumerate(asked, 1):
        state, references, *_ = said.get(f"T{i}", ["missing", ""])
        given = cited(lines_and_heads, references.split(",")) if state in ("shown", "follows") else []
        # Two letters often fit by chance: "AND/OR" is no operations research. So they count only if the model cites the line.
        named = [key for key, (_, line) in lines_and_heads.items() if found_in(text, line, 2 if key in given else 3)]
        if named:
            state, lines = "shown", [*dict.fromkeys([*named, *given])]
        else:
            state, lines = ("follows", given) if given and may_follow(text) else ("missing", [])
        terms.append(Term(text=text, must=must, skill=skill, state=state, lines=lines))
    return terms


def may_follow(text):
    """Whether a term may be concluded from other lines. A number, a degree or a licence never is."""
    return not any(c.isdigit() for c in text) and not mentions(text, WORDS["qualification"])


def read_conditions(conditions, found):
    """The conditions of the job, those that are not met first."""
    said = parts_of(found)
    states = [said.get(f"C{i}", ["unclear"])[0] for i in range(1, len(conditions) + 1)]
    return sorted((Condition(text=text, state=state if state in ("met", "unmet") else "unclear") for text, state in zip(conditions, states)),
                  key=lambda c: ("unmet", "unclear", "met").index(c.state))


def read_entries(found, pool):
    """{entry: number of points}. A job is never left out, as a gap in the work history looks bad."""
    points = {}
    for item in found:
        number, _, count = (part.strip() for part in item.partition("|"))
        entry = pool.entry(number)
        if entry and number not in points:
            points[number] = min(int(count) if count.isdecimal() else 1, MOST_POINTS) if entry.lines else 0
    for entry in pool.entries:
        if entry.kind == "experience" and entry.in_resume:
            points[entry.id] = max(points.get(entry.id, 0), min(1, len(entry.lines)))
    return points

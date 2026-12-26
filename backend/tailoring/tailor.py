"""Builds the resume for one job from scratch, and writes a cover letter if the application asks for one.

    pool of lines -> plan -> write -> check and score -> improve -> what the portal shows

The model never writes employers, titles, dates or degrees: these come from the user's lines. claims.py
checks every statement, and one that fails is replaced by the user's own words. The user sees the lines
behind every statement and decides. Nothing is kept here.
"""
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from datetime import date

from pydantic import BaseModel

from backend.ai import model
from backend.ai.costs import LimitReached
from backend.ai.prompts import LETTER_PROMPT, TAILOR_RULES
from backend.ai.replies import Letter
from backend.drafting.draft_warnings import draft_warnings, numbers_in
from backend.drafting.drafts import job_text, sentences_of
from backend.filling.form import Field, Sentence
from backend.knowledge.private import is_private
from backend.language import similar
from backend.language.dates import is_now, read_date
from backend.language.english import check_english
from backend.language.text import phrase, words
from backend.profile.profile_lines import cited
from backend.settings import AppError
from backend.tailoring.plan import ask_plan, Condition
from backend.tailoring.score import forget, found_in, in_order, Term
from backend.tailoring.sources import describe_source, HEADS, MAX_POSTING, original_text, pool_of
from backend.tailoring.write import CLOSE, Writer

LETTER = Field(id="letter", label="Cover letter", kind="textarea")
LETTER_TOKENS = 900
FIRST_PERSON = {"i", "my", "me", "mine", "myself", "we", "our", "us"}
PLACE = "Your files do not say that this belongs to {}. Put it back if it does."
VERSIONS = 2  # the better one is improved and used
LISTS = ("Made with", "Courses:")  # lines that are lists, not sentences
NEEDS = 12  # the most requirements that the letter is told about
COURSES = 8  # the most that stand next to a degree


# ---------- What the portal gets ----------


class Point(BaseModel):
    """A statement under an entry."""
    text: str
    sources: list[str] = []
    note: str = ""  # what the user should check
    follows: list[str] = []  # terms that no line names, but that follow from one
    on: bool = True  # whether it is on the page
    rank: int = 0  # 0 is the most useful for this job; the last ones go first if the page is full
    own: bool = False  # whether these are the user's own words
    impact: str = ""  # what came of the work: result, purpose, scale or none; "" if nobody said
    unsure: bool = False  # whether no file says that it belongs to this entry; only the user can put it on the page


class ResumeEntry(BaseModel):
    """A job, project, school and so on."""
    id: str
    kind: str  # experience, projects, education, certifications or other
    section: str = ""  # the heading, if it is a section of its own
    title: str = ""
    organization: str = ""
    location: str = ""
    start_date: str = ""
    end_date: str = ""
    link: str = ""
    detail: str = ""  # such as the grade
    courses: list[str] = []
    in_resume: bool = True  # false if only the knowledge base has it
    on: bool = True
    points: list[Point] = []


class Skill(BaseModel):
    """A skill, and whether it only follows from what the user did."""
    text: str
    follows: bool = False


class SkillGroup(BaseModel):
    """Skills under one name."""
    name: str
    skills: list[Skill]


class JobTerm(Term):
    """A term with the user's lines in words, and whether the original resume had it."""
    sources: list[str] = []
    before: bool = False


class TailoredResume(BaseModel):
    """Everything that the portal shows for review."""
    title: str  # of the job
    sections: list[str]  # in their order on the page
    entries: list[ResumeEntry]
    skills: list[SkillGroup]
    terms: list[JobTerm]
    conditions: list[Condition]
    score: float  # from 0 to 1, see score.py
    letter: list[Sentence] = []


# ---------- Making it ----------


def tailor(profile, entries, other, job, posting, letter, before=None):
    """The resume and, if letter is true, a cover letter for this job.

    entries, other  the knowledge base
    job             {company, title}
    before          what an earlier resume for this job found on its page, or None
    """
    check_english(posting, "job page")
    try:
        return build(profile, entries, other, job, posting, letter, before)
    finally:
        forget()


def tailor_letter(profile, entries, other, job, posting, why, before=None):
    """Only the cover letter, written again with the applicant's own reason for this job. before: as in tailor()."""
    check_english(posting, "job page")
    if is_private(why):
        raise AppError("This looks private, so it is not sent to OpenAI. Leave that part out.")
    shared, pool, posting = start(profile, entries, other, job, posting)
    if not (letter := write_letter(shared, pool, posting, before.terms if before else [], why)):
        raise AppError("The letter could not be written. Please try again.")
    return letter


def start(profile, entries, other, job, posting):
    """(the start of every prompt, the pool, the posting). OpenAI keeps the first for a while, which makes the next calls cheaper."""
    posting = "\n".join(filter(None, [job.title, job.company, posting]))
    pool = pool_of(profile, entries, other, posting)
    return [TAILOR_RULES, pool.show(), f"JOB PAGE\n{job_text(posting, MAX_POSTING)}\n\nTODAY: {date.today():%B %Y}"], pool, posting


def build(profile, entries, other, job, posting, letter, before):
    """All steps, one after the other."""
    shared, pool, posting = start(profile, entries, other, job, posting)
    try:
        plan = ask_plan(shared, pool, job, posting, before)
        writer = Writer(shared, pool, plan, posting)
        version, text = write_all(writer, (lambda: write_letter(shared, pool, posting, plan.terms)) if letter else None)
    except LimitReached:
        raise AppError("There is too much text to tailor your resume at once.",
                       "This would cost more than cents_per_tailoring in applyporter.config allows.")
    return TailoredResume(
        title=plan.title, sections=plan.sections, entries=entries_of(writer, version), skills=skills_of(plan, version), terms=terms_of(plan, pool, profile.resume),
        conditions=plan.conditions, score=round(writer.score(version), 3), letter=text)


def write_all(writer, letter):
    """The better of two versions of the resume, improved, and the letter. They are written at the same time, as each takes the
    model a while. Only one is improved, because that is what costs most. One version is enough if the money ends."""
    with ThreadPoolExecutor(3) as pool:
        texts = pool.submit(copy_context().run, letter) if letter else None
        tries = [pool.submit(copy_context().run, writer.write) for _ in range(VERSIONS)]
        errors = [error for t in tries if (error := t.exception())]
        if len(errors) == VERSIONS or any(not isinstance(e, LimitReached) for e in errors):
            raise errors[0]
        best = writer.improve(max((t.result() for t in tries if not t.exception()), key=writer.quality))
    return best, texts.result() if texts else []


def write_letter(shared, pool, posting, terms, why=""):
    """The cover letter as it was written, with a warning for each sentence that may be made up.

    terms  what the job asks for, so that the letter argues with what matters and the applicant can show
    why    the applicant's own reason for this job, or ""
    """
    needs = [t.text for t in sorted(terms, key=lambda t: not t.must) if t.state != "missing"][:NEEDS]
    question = "\n".join(["Write the letter.", *([f"REQUIREMENTS THAT THE APPLICANT CAN SHOW: {'; '.join(needs)}"] if needs else []), *([f"WHY: {why}"] if why else [])])
    try:
        reply = model.chat(LETTER_PROMPT, question, Letter, LETTER_TOKENS, shared=shared)
    except LimitReached:
        return []
    found = sentences_of(reply.letter)
    lines = pool.lines | pool.heads() | ({"F0": ("your reason", why)} if why else {})
    warnings = draft_warnings(LETTER, found, [], lines, posting)
    given = {*numbers_in(posting), *words(posting)}
    return [Sentence(text=part, warning="" if about_the_job(part, given) else warning, sources=sources_of(pool, [k for k in cited(lines, references or []) if k != "F0"]))
            for (part, references), warning in zip(found, warnings)]


def about_the_job(sentence, given):
    """Whether a sentence is about the employer and only has numbers from the job page, so that it claims nothing about the user."""
    return not FIRST_PERSON & set(words(sentence)) and set(numbers_in(sentence)) <= given


# ---------- Putting the parts together ----------


def sources_of(pool, keys):
    """The lines behind a statement, as the user reads them."""
    lines = pool.lines | pool.heads()
    return [describe_source(key, *lines[key]) for key in keys]


def follows_in(plan, text):
    """The terms in a text that no line names."""
    return [t.text for t in plan.terms if t.state == "follows" and found_in(t.text, text)]


def own_words(writer, keys, used):
    """The user's own statements among these lines that are not on the page yet."""
    lines = writer.pool.lines
    return [key for key in keys if key[0] != "F" and phrase(lines[key][1]) not in used and not lines[key][1].startswith(LISTS)
            and len(words(lines[key][1])) > 2]


def name_of(entry):
    """How the user knows an entry."""
    return entry.head["organization"] or entry.head["title"]


def points_of(writer, version):
    """{entry: its points}. A point that cannot be used becomes the user's own words, and what is
    left over is there to be put back."""
    pool, found, used = writer.pool, {e.id: [] for e in writer.pool.entries}, set()
    for point in version.points:
        text, own, on = point.text, False, not point.loose
        if point.problem:
            mine = own_words(writer, [k for k in point.lines if k in pool.entry(point.entry).lines], used)
            if not mine or pool.entry(point.entry).kind == "certifications":  # the name and date of a certificate say enough
                continue
            text, own = pool.lines[mine[0]][1].rstrip("."), True
            others = [p.text for p in version.good() if p.entry == point.entry]
            on = max(writer.near(text, others), default=0) < CLOSE  # not next to a new point that says the same
        if phrase(text) in used:
            continue
        used.add(phrase(text))
        found[point.entry].append(Point(text=text, own=own, on=on, unsure=point.loose and not own, impact="" if own else point.impact, sources=sources_of(pool, point.lines),
                                        note=PLACE.format(name_of(pool.entry(point.entry))) if point.loose and not own else "" if own else writer.doubt(text),
                                        follows=[] if own else follows_in(writer.plan, text)))
    cited_lines = {key for point in version.points for key in point.lines}
    for entry in pool.entries:
        left = own_words(writer, [k for k in entry.lines if k not in cited_lines], used)
        needed = entry.kind == "experience" and entry.id in writer.plan.points and not any(p.on for p in found[entry.id])
        found[entry.id] += [Point(text=pool.lines[key][1].rstrip("."), own=True, sources=sources_of(pool, [key]), on=needed and i == 0)
                            for i, key in enumerate(left)]
    return found


def entries_of(writer, version):
    """All entries, those of the plan first and switched on, with their points ranked."""
    pool, plan, points = writer.pool, writer.plan, points_of(writer, version)
    shown = [p for number in plan.points for p in points[number] if p.on]
    rest = [p for e in pool.entries for p in points[e.id] if not any(p is s for s in shown)]
    for rank, i in enumerate(in_order([p.text for p in shown], plan.terms)):
        shown[i].rank = rank
    for rank, i in enumerate(in_order([p.text for p in rest], plan.terms), len(shown)):
        rest[i].rank = rank
    order = by_date([*filter(None, map(pool.entry, plan.points)), *(e for e in pool.entries if e.id not in plan.points)])
    entries = []
    for entry in order:
        mine = sorted(points[entry.id], key=lambda p: p.rank)
        on = any(p.on for p in mine) and entry.id in plan.points or entry.in_resume and entry.kind in ("experience", "education", "certifications") or (
            entry.kind == "certifications" and entry.id in plan.points)
        entries.append(ResumeEntry(id=entry.id, kind=entry.kind, section=entry.section, **{part: entry.head.get(part) or "" for part in HEADS},
                                   courses=courses_of(entry, pool, plan), in_resume=entry.in_resume, on=on, points=mine))
    return entries


def by_date(entries):
    """Jobs and schools with the latest first, as recruiters and their software expect. The others stay
    in their order, which is by use for this job."""
    def latest(entry):
        """When an entry ended and started. Without an end it goes on."""
        ends, starts = (read_date(entry.head[part], entry=True) for part in ("end_date", "start_date"))
        now = not entry.head["end_date"] or is_now(entry.head["end_date"])
        return ((9999, 0) if now and starts[0] else (ends[0] or 0, ends[1] or 0)), (starts[0] or 0, starts[1] or 0)
    dated = [e for e in entries if e.kind in ("experience", "education")]
    return sorted(dated, key=latest, reverse=True) + [e for e in entries if e not in dated]


def courses_of(entry, pool, plan):
    """The courses of a school that fit the job best."""
    names = [name.strip() for key in entry.lines if entry.kind == "education" and pool.lines[key][1].startswith("Courses:")
             for name in pool.lines[key][1].partition(":")[2].split(",")]
    rows = similar.closeness(names, [t.text for t in plan.terms][:20]) if names else None
    order = sorted(range(len(names)), key=lambda i: -max(rows[i])) if rows else range(len(names))
    return [names[i] for i in order][:COURSES]


def skills_of(plan, version):
    """The groups of skills, with a mark on those that only follow from something."""
    follows = {phrase(t.text) for t in plan.terms if t.state == "follows"}
    return [SkillGroup(name=name, skills=[Skill(text=s, follows=phrase(s) in follows) for s in skills]) for name, skills in version.skills]


def terms_of(plan, pool, resume):
    """What the job asks for, with the lines that show it."""
    original = original_text(resume)
    return [JobTerm(**t.model_dump(), sources=sources_of(pool, t.lines[:3]), before=found_in(t.text, original) == 1) for t in plan.terms]

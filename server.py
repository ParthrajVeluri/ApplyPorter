#!/usr/bin/env python3
"""The server of the ApplyPorter extension and portal: this file has the addresses that fill in
forms. Those for the list of applications are in backend/tracking/applications.py.

    .venv/bin/python server.py

It passes text between the extension and the model and keeps none of it. It will run on a
serverless host without a GPU, so nothing may rely on what an earlier request left in memory or on
disk, and nothing may run on after a reply. Never log request bodies, answers or error messages,
as these can hold what the user wrote. docs/api.md describes every address.
"""
import base64
import binascii
import logging
import tempfile
import threading
import traceback
from contextlib import contextmanager
from dataclasses import asdict
from functools import partial
from pathlib import Path
from typing import Annotated

import uvicorn
from fastapi import APIRouter, Depends, FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel, StringConstraints

from backend.accounts import login
from backend.ai.costs import spending
from backend.ai.model import on_gpu
from backend.drafting.drafts import draft_answers, is_general
from backend.filling.answers import QUESTIONS, answer_fields
from backend.filling.form import Fact, Field, Profile
from backend.filling.simple_fields import entries_of, section_kind
from backend.language import similar
from backend.profile.learning import Observation, classify, learn, tidy
from backend.knowledge.join import Correction, FileEntries, Joined, join
from backend.knowledge.read_file import read_file, Statement
from backend.profile.resume_reader import ask_model, check, read_pages
from backend.filling.known_answers import asks_for_letter
from backend.tailoring.check_file import lost_values
from backend.tailoring.score import coverage, forget, score, Term
from backend.tailoring.plan import Asked
from backend.tailoring.tailor import tailor, tailor_letter
from backend.settings import ROOT, UNAVAILABLE, AppError, in_dev_mode, model_name, provider, settings
from backend.tracking import applications

PORT = 8000

app = FastAPI(title="ApplyPorter", docs_url=None, redoc_url=None, openapi_url=None)
log = logging.getLogger("uvicorn.error")
app.include_router(login.router)
app.include_router(applications.router)
one_at_a_time = threading.Lock()  # a small graphics card cannot run two model calls at once


# ---------- What the extension sends ----------

class ResumeFile(BaseModel):
    """A resume to read."""
    name: str
    data: str  # base64


class ReferenceFile(ResumeFile):
    """A file of the reference folder to read."""
    person: str = ""  # the user's name, as a file can also name other people


class FinishedFile(ResumeFile):
    """A saved resume, and what a program that reads it must find."""
    values: list[str]


class JoinRequest(BaseModel):
    """What was read from each file, and what the user corrected."""
    files: list[FileEntries]
    corrections: list[Correction] = []


class Page(BaseModel):
    """What was used for this page of the application before. The extension keeps count,
    because this server keeps nothing."""
    before: float = 0  # dollars
    questions: int = 0
    drafts: int = 0
    pages: bool = False  # more pages of the application are likely to follow


class Numbers(BaseModel):
    """The numbers of the facts, which similar.py calculated for an earlier request."""
    numbers: dict[str, str] = {}


class AnswersRequest(Numbers):
    """Fields of a form to answer, or to write drafts for."""
    profile: Profile
    fields: list[Field]
    posting: str = ""
    page: Page = Page()


class Section(BaseModel):
    """A list on the page to which blocks can be added, such as one for each job."""
    id: str
    label: str  # the heading
    button: str = ""  # what the button adds, if it says so


class SectionsRequest(BaseModel):
    """The sections of a page, and the resume whose entries may go into them."""
    resume: dict
    sections: list[Section]


class KeepRequest(BaseModel):
    """A reviewed draft that may be of use for other applications."""
    profile: Profile
    question: str
    text: str
    posting: str = ""


class LearnRequest(Numbers):
    """What the user filled in by hand, and the facts that are known already."""
    facts: list[Fact]
    observations: list[Observation]


class TidyRequest(Numbers):
    """The facts among which to look for doubles. Their values are not needed."""
    facts: list[Fact]


class ClassifyRequest(BaseModel):
    """Topics of facts, to find out which are private."""
    topics: dict[str, str]  # fact id -> topic, never the value


class Job(BaseModel):
    """The job that a resume is tailored to."""
    company: str = ""
    title: str = ""


class ScoreRequest(BaseModel):
    """A resume as the user edited it, and what the job asks for."""
    terms: list[Term]
    points: list[str]  # the statements, titles and degrees
    rest: list[str]  # the skills


class TailorRequest(BaseModel):
    """What a tailored resume is made from."""
    profile: Profile
    job: Job
    posting: str
    entries: list[Joined] = []  # the knowledge base
    other: list[Statement] = []
    letter: bool = False  # whether the application has a place for a cover letter
    before: Asked | None = None  # what an earlier resume for the same job found on its page
    why: Annotated[str, StringConstraints(max_length=600)] = ""  # the user's own reason for this job, for /letter


class LetterRequest(BaseModel):
    """The fields of a form, to find out whether it asks for a cover letter."""
    fields: list[Field]


# ---------- Who may use the server, and what goes wrong ----------

@app.middleware("http")
async def only_our_apps(request, call_next):
    """Keep websites the user visits from using this server: only the extension and the portal may. In dev mode, also show test pages."""
    if in_dev_mode():
        from dev import pages  # not needed on a real server
        if found := pages.respond(request.method, request.headers.get("host", ""), str(request.url.path),
                                  request.url.query):
            return found
    host = request.headers.get("host", "").rsplit(":", 1)[0]
    origin = request.headers.get("origin", "")
    scheme, _, extension = origin.partition("://")
    allowed = settings()["server"]["extensions"]
    from_extension = scheme == "chrome-extension" and (not allowed or extension in allowed)
    ours = from_extension or origin == settings()["server"]["portal"].rstrip("/")
    if host not in settings()["server"]["hosts"] or (request.method != "GET" and not ours):
        return JSONResponse({"error": "only ApplyPorter's own extension and portal may use this"}, 403)
    try:
        return await login.with_login(request, call_next)
    except Exception as err:
        note_problem(err)
        return JSONResponse({"error": UNAVAILABLE}, 500)


def note_problem(err):
    """Log where in the code something went wrong, but not the message, which can hold what the
    user wrote."""
    places = [f"{Path(f.filename).name}:{f.lineno} {f.name}" for f in traceback.extract_tb(err.__traceback__)
              if f.filename.startswith(str(ROOT)) and "/.venv/" not in f.filename]
    log.error("%s at %s", type(err).__name__, " > ".join(places[-4:]) or "an unknown place")


@app.exception_handler(AppError)
async def show_error(request, err):
    """Tell the user what is wrong. Only developers see the technical details."""
    if in_dev_mode():
        return JSONResponse({"error": str(err)}, err.status)
    note_problem(err)
    return JSONResponse({"error": err.message}, err.status)


@contextmanager
def model_work(**page):
    """Wait for the model if it is a local one, and add up what the calls cost."""
    with spending(**page) as spent:
        if provider() == "ollama":
            with one_at_a_time:
                yield spent
        else:
            yield spent


def used(spent):
    """What this page has used so far, which the extension sends along with its next request.
    In dev mode also the details, which the panel shows."""
    count = {"page": {"before": spent.before + spent.dollars, "questions": spent.questions, "drafts": spent.drafts}}
    return count | ({"spent": {**asdict(spent), "limit": spent.limit}} if in_dev_mode() else {})


# ---------- The web addresses ----------

forms = APIRouter()  # filling in a form works without a login
in_depth = APIRouter(dependencies=[Depends(login.may_use_ai)])  # drafts, tailoring and the knowledge base need one


@app.get("/health")
def health():
    """Whether the server runs, in which mode, and who gets the user's text."""
    local = provider() == "ollama"
    details = {"models": [model_name()], "on_gpu": on_gpu()} if in_dev_mode() else {}
    return {"app": "ApplyPorter", "mode": settings()["app"]["mode"], "provider": provider(),
            "login": settings()["server"]["portal"] if settings()["server"]["login"] == "yes" else None,  # where to log in
            "cached": not local and settings()["openai"]["cache"] != "off",
            # A small local model does better with a few questions at a time.
            "questions": 6 if local else QUESTIONS, "drafts": 1 if local else 10, **details}


def pages_of_file(file):
    """The text of an uploaded file, page by page, without a model."""
    try:
        data = base64.b64decode(file.data, validate=True)
    except binascii.Error:
        raise AppError("the file did not arrive intact")
    # The command-line tools that read files need a real one; it is deleted right away.
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / ("resume" + Path(file.name).suffix.lower())
        path.write_bytes(data)
        return read_pages(path)


@in_depth.post("/knowledge/read")
def read_reference(file: ReferenceFile):
    """What one file of the reference folder says about the user. One request for each file."""
    pages = pages_of_file(file)
    with model_work(limited=True, most=settings()["openai"]["cents_per_file"] or None) as spent:
        found = read_file(file.name, pages, file.person)
    return {**found.model_dump(), **used(spent)}


@in_depth.post("/knowledge/join")
def join_files(request: JoinRequest):
    """One list of entries from all files. No model is asked."""
    entries, other = join(request.files, request.corrections)
    return {"entries": entries, "other": other}


@in_depth.post("/check-file")
def check_file(file: FinishedFile):
    """Read a finished resume back as an employer's system would. No model is asked."""
    return {"lost": lost_values(pages_of_file(file), file.values)}


@forms.post("/asks-for-letter")
def letter_field(request: LetterRequest):
    """Whether one of the fields is for a cover letter. No model is asked."""
    return {"letter": any(asks_for_letter(field) for field in request.fields)}


@in_depth.post("/tailor")
def tailored(request: TailorRequest):
    """Build the resume for a job, with a cover letter if the application asks for one."""
    with model_work(limited=True, pages=True, most=settings()["openai"]["cents_per_tailoring"] or None) as spent:
        found = tailor(request.profile, request.entries, request.other, request.job, request.posting, request.letter, request.before)
    return {**found.model_dump(), **used(spent)}


@in_depth.post("/letter")
def letter_again(request: TailorRequest):
    """Write only the cover letter again, with the user's own reason for this job."""
    with model_work(limited=True, pages=True, most=settings()["openai"]["cents_per_tailoring"] or None) as spent:
        found = tailor_letter(request.profile, request.entries, request.other, request.job, request.posting, request.why, request.before)
    return {"letter": found, **used(spent)}


@in_depth.post("/score")
def scored(request: ScoreRequest):
    """How well an edited resume matches the job. No model is asked."""
    try:
        return {"score": round(score(request.terms, request.points, request.rest), 3),
                "found": coverage(request.terms, request.points, request.rest)}
    finally:
        forget()


@forms.post("/resume")
def resume(file: ResumeFile):
    """Turn a resume into JSON, and list what may be wrong or missing in it."""
    text = "\n".join(pages_of_file(file)).strip()
    with model_work() as spent:
        result = ask_model(text)
    invented, missing = check(result, text)
    return {"resume": result, "invented": invented, "missing": missing, **used(spent)}


def filled(request, work):
    """Answers or drafts for the fields of a form, within the limit of its page."""
    with model_work(limited=True, **request.page.model_dump()) as spent, similar.remembering(request.numbers) as new:
        found = work(request.fields, request.profile, request.posting)
    return {"answers": found, "numbers": new, **used(spent)}


@forms.post("/answers")
def answers(request: AnswersRequest, drafts: Annotated[bool, Depends(login.has_login)]):
    """Answer the fields of a form, with drafts for the open questions if the user is logged in and there is
    money left."""
    return filled(request, partial(answer_fields, drafts=drafts))


@in_depth.post("/draft")
def draft(request: AnswersRequest):
    """Write the drafts that did not come with the answers."""
    return filled(request, draft_answers)


# The others need neither OpenAI nor Ollama, so they cost nothing.

@forms.post("/sections")
def sections(request: SectionsRequest):
    """How many blocks to add to each section: one for each entry of the resume."""
    kinds = [section_kind(s.label) or section_kind(s.button) for s in request.sections]
    return {"sections": [{"id": s.id, "count": len(entries_of(kind, request.resume)),
                          # The name that the fields of its blocks get.
                          "label": s.label if section_kind(s.label) else s.button}
                         for s, kind in zip(request.sections, kinds) if kind and kinds.count(kind) == 1]}


@forms.post("/general")
def general(request: KeepRequest):
    """Whether a reviewed draft can be used again in another application."""
    return {"general": is_general(request.question, request.text, request.profile, request.posting)}


@forms.post("/learn")
def learn_answers(request: LearnRequest):
    """Propose changes to the user's facts. The extension saves them on the device."""
    with similar.remembering(request.numbers) as new:
        return {"changes": learn(request.observations, request.facts), "numbers": new}


@forms.post("/classify")
def classify_topics(request: ClassifyRequest):
    """Say which topics are private, or about the user as a person."""
    return {"topics": classify(request.topics)}


@forms.post("/tidy")
def tidy_facts(request: TidyRequest):
    """Find facts that may be merged or removed. The user decides."""
    with similar.remembering(request.numbers) as new:
        similar_ones, unused = tidy(request.facts)
        return {"similar": similar_ones, "unused": unused, "numbers": new}


app.include_router(forms)
app.include_router(in_depth)


def main():
    """Check the settings and run the server on this computer."""
    try:
        config = settings()
    except AppError as err:
        raise SystemExit(f"error: {err}")
    if in_dev_mode():
        print(f"Dev mode. Test pages: http://localhost:{PORT}/")
    elif not config["server"]["extensions"]:
        print("warning: 'extensions' in applyporter.config is empty, so any extension can use this server")
    uvicorn.run(app, host="127.0.0.1", port=PORT)


if __name__ == "__main__":
    main()

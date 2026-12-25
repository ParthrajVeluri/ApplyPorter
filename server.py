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
from pathlib import Path

import uvicorn
from fastapi import Depends, FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from backend.accounts.login import login_details, may_use_ai
from backend.ai.costs import spending
from backend.ai.model import on_gpu
from backend.drafting.drafts import draft_answers, is_general
from backend.filling.answers import QUESTIONS, answer_fields
from backend.filling.form import Fact, Field, Profile
from backend.filling.simple_fields import entries_of, section_kind
from backend.language import similar
from backend.profile.learning import Observation, classify, learn, tidy
from backend.profile.resume_reader import ask_model, check, read_text
from backend.settings import ROOT, UNAVAILABLE, AppError, in_dev_mode, model_name, provider, settings
from backend.tracking import applications

PORT = 8000

app = FastAPI(title="ApplyPorter", docs_url=None, redoc_url=None, openapi_url=None)
log = logging.getLogger("uvicorn.error")
app.include_router(applications.router)
one_at_a_time = threading.Lock()  # a small graphics card cannot run two model calls at once


# ---------- What the extension sends ----------

class ResumeFile(BaseModel):
    """A resume to read."""
    name: str
    data: str  # base64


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
        return await call_next(request)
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

LOGIN = [Depends(may_use_ai)]  # filling in forms costs money, so it needs a login


@app.get("/health")
def health():
    """Whether the server runs, in which mode, and who gets the user's text."""
    local = provider() == "ollama"
    details = {"models": [model_name()], "on_gpu": on_gpu()} if in_dev_mode() else {}
    return {"app": "ApplyPorter", "mode": settings()["app"]["mode"], "provider": provider(),
            "login": login_details(),
            "cached": not local and settings()["openai"]["cache"] != "off",
            # A small local model does better with a few questions at a time.
            "questions": 6 if local else QUESTIONS, "drafts": 1 if local else 10, **details}


@app.post("/resume", dependencies=LOGIN)
def resume(file: ResumeFile):
    """Turn a resume into JSON, and list what may be wrong or missing in it."""
    try:
        data = base64.b64decode(file.data, validate=True)
    except binascii.Error:
        raise AppError("the file did not arrive intact")
    # The command-line tools that read resumes need a real file; it is deleted right away.
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / ("resume" + Path(file.name).suffix.lower())
        path.write_bytes(data)
        text = read_text(path)
    with model_work() as spent:
        result = ask_model(text)
    invented, missing = check(result, text)
    return {"resume": result, "invented": invented, "missing": missing, **used(spent)}


@app.post("/answers", dependencies=LOGIN)
def answers(request: AnswersRequest):
    """Answer the fields of a form, with drafts for the open questions if there is money left."""
    with model_work(limited=True, **request.page.model_dump()) as spent, similar.remembering(request.numbers) as new:
        found = answer_fields(request.fields, request.profile, request.posting)
    return {"answers": found, "numbers": new, **used(spent)}


@app.post("/draft", dependencies=LOGIN)
def draft(request: AnswersRequest):
    """Write the drafts that did not come with the answers."""
    with model_work(limited=True, **request.page.model_dump()) as spent, similar.remembering(request.numbers) as new:
        found = draft_answers(request.fields, request.profile, request.posting)
    return {"answers": found, "numbers": new, **used(spent)}


# The others need neither OpenAI nor Ollama, so they cost nothing.

@app.post("/sections", dependencies=LOGIN)
def sections(request: SectionsRequest):
    """How many blocks to add to each section: one for each entry of the resume."""
    kinds = [section_kind(s.label) or section_kind(s.button) for s in request.sections]
    return {"sections": [{"id": s.id, "count": len(entries_of(kind, request.resume)),
                          # The name that the fields of its blocks get.
                          "label": s.label if section_kind(s.label) else s.button}
                         for s, kind in zip(request.sections, kinds) if kind and kinds.count(kind) == 1]}


@app.post("/general", dependencies=LOGIN)
def general(request: KeepRequest):
    """Whether a reviewed draft can be used again in another application."""
    return {"general": is_general(request.question, request.text, request.profile, request.posting)}


@app.post("/learn", dependencies=LOGIN)
def learn_answers(request: LearnRequest):
    """Propose changes to the user's facts. The extension saves them on the device."""
    with similar.remembering(request.numbers) as new:
        return {"changes": learn(request.observations, request.facts), "numbers": new}


@app.post("/classify", dependencies=LOGIN)
def classify_topics(request: ClassifyRequest):
    """Say which topics are private, or about the user as a person."""
    return {"topics": classify(request.topics)}


@app.post("/tidy", dependencies=LOGIN)
def tidy_facts(request: TidyRequest):
    """Find facts that may be merged or removed. The user decides."""
    with similar.remembering(request.numbers) as new:
        similar_ones, unused = tidy(request.facts)
        return {"similar": similar_ones, "unused": unused, "numbers": new}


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

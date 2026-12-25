#!/usr/bin/env python3
"""The server of the ApplyPorter browser extension. While developing:

    .venv/bin/python server.py

It will run on a serverless host without a GPU, so nothing may rely on what an earlier request
left in memory or on disk, and nothing may run on after a reply.

It passes text between the extension and the model and keeps none of it: there is no
database, and only request paths are logged. Never log request bodies or answers here.
"""
import base64
import binascii
import tempfile
import threading
from contextlib import contextmanager
from dataclasses import asdict
from pathlib import Path

import uvicorn
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel

import similar
import simple_fields as simple
from facts import Fact, Observation, classify, learn, tidy
from form_filler import QUESTIONS, Field, Profile, answer_fields, draft_answers, is_general
from model import AppError, model_name, on_gpu, provider, settings, spending
from resume_to_json import ask_model, check, read_text

PORT = 8000

app = FastAPI(title="ApplyPorter", docs_url=None, redoc_url=None, openapi_url=None)
one_at_a_time = threading.Lock()  # a small graphics card cannot run two model calls at once


@contextmanager
def model_work(**page):
    """Wait for the model if it is a local one, and add up what the calls cost."""
    with spending(**page) as spent:
        if provider() == "ollama":
            with one_at_a_time:
                yield spent
        else:
            yield spent


def bill(spent):
    """What the panel shows, and sends along with the next request for the same page."""
    return {**asdict(spent), "limit": spent.limit}


class ResumeFile(BaseModel):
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
    numbers: dict[str, str] = {}  # of the facts, calculated by similar.py for an earlier request


class AnswersRequest(Numbers):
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
    resume: dict
    sections: list[Section]


class KeepRequest(BaseModel):
    profile: Profile
    question: str
    text: str
    posting: str = ""


class LearnRequest(Numbers):
    facts: list[Fact]
    observations: list[Observation]


class TidyRequest(Numbers):
    facts: list[Fact]


class ClassifyRequest(BaseModel):
    topics: dict[str, str]  # fact id -> topic, never the value


@app.middleware("http")
async def only_the_extension(request, call_next):
    """Keep websites the user visits from using this server."""
    host = request.headers.get("host", "").rsplit(":", 1)[0]
    scheme, _, extension = request.headers.get("origin", "").partition("://")
    allowed = [x.strip() for x in settings()["server"]["extensions"].split(",") if x.strip()]
    if host not in [h.strip() for h in settings()["server"]["hosts"].split(",")] or request.method != "GET" and (
            scheme != "chrome-extension" or allowed and extension not in allowed):
        return JSONResponse({"error": "only the ApplyPorter extension may use this"}, 403)
    return await call_next(request)


@app.exception_handler(AppError)
async def show_error(request, err):
    return JSONResponse({"error": str(err)}, 422)


@app.get("/health")
def health():
    local = provider() == "ollama"
    return {"app": "ApplyPorter", "provider": provider(),
            "models": [model_name()],
            "cached": not local and settings()["openai"]["cache"] != "off", "on_gpu": on_gpu(),
            # A small local model does better with a few questions at a time.
            "questions": 6 if local else QUESTIONS, "drafts": 1 if local else 10}


@app.post("/resume")
def resume(file: ResumeFile):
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
    return {"resume": result, "invented": invented, "missing": missing, "spent": bill(spent)}


@app.post("/answers")
def answers(request: AnswersRequest):
    with model_work(limited=True, **request.page.model_dump()) as spent, similar.remembering(request.numbers) as new:
        found = answer_fields(request.fields, request.profile, request.posting)
    return {"answers": found, "spent": bill(spent), "numbers": new}


@app.post("/draft")
def draft(request: AnswersRequest):
    with model_work(limited=True, **request.page.model_dump()) as spent, similar.remembering(request.numbers) as new:
        found = draft_answers(request.fields, request.profile, request.posting)
    return {"answers": found, "spent": bill(spent), "numbers": new}


# The others need neither OpenAI nor Ollama, so they cost nothing.

@app.post("/sections")
def sections(request: SectionsRequest):
    """How many blocks to add to each section: one for each entry of the resume."""
    kinds = [simple.section_kind(s.label) or simple.section_kind(s.button) for s in request.sections]
    return {"sections": [{"id": s.id, "count": len(simple.entries_of(kind, request.resume)),
                          # The name that the fields of its blocks get.
                          "label": s.label if simple.section_kind(s.label) else s.button}
                         for s, kind in zip(request.sections, kinds) if kind and kinds.count(kind) == 1]}


@app.post("/general")
def general(request: KeepRequest):
    """Whether a reviewed draft can be used again in another application."""
    return {"general": is_general(request.question, request.text, request.profile, request.posting)}


@app.post("/learn")
def learn_answers(request: LearnRequest):
    """Propose changes to the user's facts. The extension saves them on the device."""
    with similar.remembering(request.numbers) as new:
        return {"changes": learn(request.observations, request.facts), "numbers": new}


@app.post("/classify")
def classify_topics(request: ClassifyRequest):
    return {"topics": classify(request.topics)}


@app.post("/tidy")
def tidy_facts(request: TidyRequest):
    """Find facts that may be merged or removed. The user decides."""
    with similar.remembering(request.numbers) as new:
        similar_ones, unused = tidy(request.facts)
        return {"similar": similar_ones, "unused": unused, "numbers": new}


if __name__ == "__main__":
    try:
        settings()
    except AppError as err:
        raise SystemExit(f"error: {err}")
    uvicorn.run(app, host="127.0.0.1", port=PORT)

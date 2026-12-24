#!/usr/bin/env python3
"""Local server for the ApplyPorter browser extension.

    .venv/bin/python server.py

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
from facts import Fact, Observation, classify, learn, tidy
from form_filler import QUESTIONS, Field, Profile, answer_fields, draft_answers
from model import AppError, form_limit, model_name, on_gpu, provider, settings, spending
from resume_to_json import ask_model, check, read_text

PORT = 8000

app = FastAPI(title="ApplyPorter", docs_url=None, redoc_url=None, openapi_url=None)
one_at_a_time = threading.Lock()  # a small graphics card cannot run two model calls at once


@contextmanager
def model_work(limit=None):
    """Wait for the model if it is a local one, and add up what the calls cost."""
    with spending(limit) as spent:
        if provider() == "ollama":
            with one_at_a_time:
                yield spent
        else:
            yield spent


def money_left(already_spent):
    """What may still be spent on a form, in dollars, or None if there is no limit."""
    limit = form_limit()
    return None if limit is None else max(limit - already_spent, 0)


class ResumeFile(BaseModel):
    name: str
    data: str  # base64


class AnswersRequest(BaseModel):
    profile: Profile
    fields: list[Field]
    posting: str = ""
    spent: float = 0  # dollars that this form has cost so far


class DraftRequest(BaseModel):
    profile: Profile
    fields: list[Field]
    posting: str = ""
    spent: float = 0  # dollars that this form has cost so far


class LearnRequest(BaseModel):
    facts: list[Fact]
    observations: list[Observation]


class TidyRequest(BaseModel):
    facts: list[Fact]


class ClassifyRequest(BaseModel):
    topics: dict[str, str]  # fact id -> topic, never the value


@app.middleware("http")
async def only_the_extension(request, call_next):
    """Keep websites the user visits from using this server."""
    host = request.headers.get("host", "").rsplit(":", 1)[0]
    origin = request.headers.get("origin", "")
    if host not in ("localhost", "127.0.0.1") or (
            request.method != "GET" and not origin.startswith("chrome-extension://")):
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
    return {"resume": result, "invented": invented, "missing": missing, "spent": asdict(spent)}


@app.post("/answers")
def answers(request: AnswersRequest):
    with model_work(money_left(request.spent)) as spent:
        found = answer_fields(request.fields, request.profile, request.posting)
    return {"answers": found, "spent": asdict(spent)}


@app.post("/draft")
def draft(request: DraftRequest):
    with model_work(money_left(request.spent)) as spent:
        found = draft_answers(request.fields, request.profile, request.posting)
    return {"answers": found, "spent": asdict(spent)}


# The next three need neither OpenAI nor Ollama, so they cost nothing.

@app.post("/learn")
def learn_answers(request: LearnRequest):
    """Propose changes to the user's facts. The extension saves them on the device."""
    return {"changes": learn(request.observations, request.facts)}


@app.post("/classify")
def classify_topics(request: ClassifyRequest):
    return {"topics": classify(request.topics)}


@app.post("/tidy")
def tidy_facts(request: TidyRequest):
    """Find facts that may be merged or removed. The user decides."""
    similar_ones, unused = tidy(request.facts)
    return {"similar": similar_ones, "unused": unused}


if __name__ == "__main__":
    try:
        settings()
    except AppError as err:
        raise SystemExit(f"error: {err}")
    similar.load_in_background()
    uvicorn.run(app, host="127.0.0.1", port=PORT)

"""Tests use the developer's own Resume.pdf and resume.json, which are not in the repository.

Never write details from those files into the tests. The facts below are test values.
"""
import json
import os
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
import uvicorn

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ["APPLYPORTER_CONFIG"] = str(Path(__file__).with_name("data") / "test.config")  # dev mode

from extension import browser, panel_build  # noqa: E402, F401  (fixtures, which pytest finds here)

TEST_FACTS = [
    {"topic": "Authorized to work in Testland", "value": "Yes"},
    {"topic": "Earliest start date", "value": "March 2, 2031"},
    {"topic": "Languages I work in", "value": "Testish and Mocklandic"},
    {"topic": "Willing to relocate", "value": "No"},
    {"topic": "Days I can work", "value": "Monday and Tuesday"},
    {"topic": "Willing to work in the office", "value": "Yes"},
    {"topic": "Notice period", "value": "Two weeks"},
    {"topic": "City I live in", "value": "Sampleville, Testland"},
    {"topic": "Work permit", "value": "Test Permit"},
]


@pytest.fixture(autouse=True)
def no_real_model(monkeypatch):
    """No test may reach OpenAI or Ollama, or use the real key."""
    from backend.ai import model
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-not-a-real-key")

    def refuse(*_, **__):
        """Stands in for every call to a model."""
        raise AssertionError("a test tried to reach a real model")
    monkeypatch.setattr(model.openai.OpenAI, "responses", property(refuse))
    monkeypatch.setattr(model, "httpx", SimpleNamespace(**{**vars(httpx), "post": refuse, "get": refuse}))


@pytest.fixture(scope="session")
def server_port():
    """One server for the whole run, in this process, so that tests can replace parts of it. It
    takes a free port, so your own server can keep running."""
    import server
    running = uvicorn.Server(uvicorn.Config(server.app, port=0, log_level="error", lifespan="off"))
    thread = threading.Thread(target=running.run, daemon=True)
    thread.start()
    while not running.started:
        assert thread.is_alive(), "The server did not start"
        time.sleep(0.05)
    yield running.servers[0].sockets[0].getsockname()[1]
    running.should_exit = running.force_exit = True
    thread.join(timeout=20)


@pytest.fixture(scope="session")
def resume():
    """What was read from the developer's own resume."""
    path = ROOT / "resume.json"
    if not path.is_file() or not (ROOT / "Resume.pdf").is_file():
        pytest.skip("needs your Resume.pdf, and resume.json made with python -m backend.profile.resume_reader")
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture
def facts():
    """Made-up facts that AI may use."""
    return [{**fact, "private": False} for fact in TEST_FACTS]

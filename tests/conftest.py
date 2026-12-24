"""Tests use the developer's own Resume.pdf and resume.json, which are not in the repository.

Never write details from those files into the tests. The facts below are test values.
"""
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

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
    import model
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-not-a-real-key")

    def refuse(*_, **__):
        raise AssertionError("a test tried to reach a real model")
    monkeypatch.setattr(model.openai.OpenAI, "responses", property(refuse))
    monkeypatch.setattr(model.urllib.request, "urlopen", refuse)


@pytest.fixture(scope="session")
def resume():
    path = ROOT / "resume.json"
    if not path.is_file() or not (ROOT / "Resume.pdf").is_file():
        pytest.skip("needs your Resume.pdf, and resume.json made with resume_to_json.py")
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture
def facts():
    return [{**fact, "private": False} for fact in TEST_FACTS]

"""Sorting questions with Sentence Transformers, on questions that were not used to set it up."""
import json
from pathlib import Path

import pytest

from backend import similar


QUESTIONS = json.loads((Path(__file__).with_name("data") / "questions.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module", autouse=True)
def loaded():
    if not similar.load():
        pytest.skip("Sentence Transformers is not installed")


def test_private_questions_are_never_taken_for_ordinary_ones():
    for part in ("tune", "test"):
        for kind in ("self_identification", "secret", "signature", "consent"):
            for question in QUESTIONS[part][kind]:
                assert similar.clear_kind(question) != "fact", question


def test_most_questions_are_sorted_right():
    found = [(similar.clear_kind(q), kind) for kind, questions in QUESTIONS["test"].items() for q in questions]
    assert sum(a == b for a, b in found) > 0.6 * len(found)
    assert sum(a not in (None, b) for a, b in found) < 0.1 * len(found)


def test_file_fields():
    for label, purpose in {**QUESTIONS["files"]["tune"], **QUESTIONS["files"]["test"]}.items():
        assert similar.clear_kind(label, "file_examples") in (None, purpose), label
    assert similar.clear_kind("Upload résumé", "file_examples") == "resume"

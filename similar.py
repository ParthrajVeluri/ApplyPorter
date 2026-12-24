"""Finds questions with a similar meaning, for free and on this computer.

It uses Sentence Transformers, which turns a text into numbers so that texts with a similar
meaning are close together, also in different languages. It never sees the user's answers,
only questions and topics, and it keeps nothing except the examples from form_labels.json.

Similar is not the same: "I am a veteran" is close to "I am not a veteran". So this never
decides on an answer; it only sorts questions, and picks what may be relevant.

Everything returns None while the model is not loaded or not installed.
"""
import json
import threading
from pathlib import Path

MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
LABELS = json.loads(Path(__file__).with_name("form_labels.json").read_text(encoding="utf-8"))

# Limits, from 0 (nothing in common) to 1. Set with the "tune" questions in tests/questions.json.
KNOWN = 0.5  # less than this is not like any example
MARGIN = 0.08  # how far the best kind must be ahead of the others
SAME = 0.73  # two questions may be about the same fact

_model = None
_missing = False  # tried without success, so do not try again for every request
_examples = {}  # name of a group of examples -> (their kinds, their numbers)
_loading = threading.Lock()


def load():
    """Load the model, and download it the first time. Takes some seconds."""
    global _model, _missing
    with _loading:
        if _model is not None or _missing:
            return _model is not None
        _missing = True  # until it works
        try:
            import torch
            from sentence_transformers import SentenceTransformer
            torch.set_num_threads(min(4, torch.get_num_threads()))  # more is far slower for short texts
        except ImportError:
            return False
        for local in (True, False):  # ask the internet only if it was never downloaded
            try:
                model = SentenceTransformer(MODEL, device="cpu", local_files_only=local)
                break
            except (OSError, ValueError):
                continue
        else:
            return False
        for name in ("examples", "file_examples"):
            pairs = [(kind, text) for kind, texts in LABELS[name].items() for text in texts]
            _examples[name] = [k for k, _ in pairs], numbers(model, [t for _, t in pairs])
        _model, _missing = model, False
        return True


def load_in_background():
    threading.Thread(target=load, daemon=True).start()


def numbers(model, texts):
    return model.encode([t[:400] for t in texts], normalize_embeddings=True, show_progress_bar=False)


def closeness(texts, others):
    """How similar each text is to each of the others, as a list of rows."""
    if _model is None or not texts or not others:
        return None
    return (numbers(_model, texts) @ numbers(_model, others).T).tolist()


def pairs(texts, most=30):
    """The positions of texts that may mean the same, the most similar ones first."""
    if _model is None or len(texts) < 2:
        return []
    known = numbers(_model, texts)
    scores = known @ known.T
    found = [(float(scores[a][b]), a, int(b)) for a in range(len(texts))
             for b in (scores[a] >= SAME).nonzero()[0] if b > a]
    return [(a, b) for _, a, b in sorted(found, reverse=True)[:most]]


def ranking(text, group):
    """[(closeness, kind)], best first."""
    kinds, known = _examples[group]
    best = {}
    for kind, score in zip(kinds, (numbers(_model, [text]) @ known.T)[0].tolist()):
        best[kind] = max(score, best.get(kind, -1))
    return sorted(((score, kind) for kind, score in best.items()), reverse=True)


def clear_kind(text, group="examples"):
    """The kind of the most similar example, or None if that is not clear."""
    if _model is None or not text.strip():
        return None
    (first, kind), (second, _), *_ = ranking(text, group)
    return kind if first >= KNOWN and first - second >= MARGIN else None


def maybe_private(text):
    """Whether a question is about as close to self-identification as to anything else."""
    if _model is None or not text.strip():
        return False
    ranked = ranking(text, "examples")
    score = next(s for s, kind in ranked if kind == "self_identification")
    return score >= KNOWN and ranked[0][0] - score < MARGIN

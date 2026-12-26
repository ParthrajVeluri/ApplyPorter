"""Finds questions with a similar meaning, for free, on a processor and without PyTorch.

The Sentence Transformers model turns a text into numbers so that texts with a similar meaning
are close together. It runs with ONNX Runtime in a compact form,
because the server has little memory and must start fast. It keeps nothing except the examples
from form_labels.json.

Similar is not the same: "I am a veteran" is close to "I am not a veteran". So this never
decides on an answer; it only sorts questions, and picks what may be relevant.

Everything returns None while the model is not loaded or not there.

    python -m backend.language.similar    gets the model and calculates the numbers of the
                                 examples. Do this once after installing, when building the
                                 server, and after changing the examples in form_labels.json.
"""
import base64
import hashlib
import json
import threading
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

from backend.language.labels import LABELS
from backend.settings import DATA, ROOT

FILES = ROOT / "models"
EXAMPLES = DATA / "example_numbers.json"  # the examples as numbers, so that a start is fast
SOURCE = ("https://huggingface.co/sentence-transformers/all-MiniLM-L12-v2/"
          "resolve/a50ef00143b4d5391434df20ae11632588ac25be/")
CHECKSUMS = {
    "onnx/model_quint8_avx2.onnx": "3c5e33c478496a43413086336955119154d56f3c3d0dccadb484041dc1ce762d",
    "tokenizer.json": "be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037",
}

# Limits, from 0 (nothing in common) to 1. Set with the "tune" questions in tests/data/questions.json.
KNOWN = 0.4  # less than this is not like any example
MARGIN = 0.05  # how far the best kind must be ahead of the others
SAME = 0.7  # two questions may be about the same fact

LONGEST = 128  # tokens in a text

_model = None  # (tokenizer, ONNX session)
_missing = False  # tried without success, so do not try again for every request
_examples = {}  # name of a group of examples -> (their kinds, their numbers)
_loading = threading.Lock()


def load():
    """Load the model. Takes about two seconds the first time."""
    global _model, _missing
    with _loading:
        if _model is not None or _missing:
            return _model is not None
        try:
            model = open_model()
        except (ImportError, OSError):
            _missing = True
            return False
        saved = json.loads(EXAMPLES.read_text(encoding="utf-8")) if EXAMPLES.is_file() else {}
        for name in ("examples", "file_examples"):
            kinds, texts = group(name)
            fresh = saved.get(name, {}).get("of") == fingerprint(texts)
            _examples[name] = kinds, (unpack(saved[name]["numbers"], small=False) if fresh else numbers(model, texts))
        _model = model
        return True


def open_model():
    """Open the language model from the models folder."""
    import onnxruntime
    from tokenizers import Tokenizer
    model, tokenizer = (FILES / Path(name).name for name in CHECKSUMS)
    if not model.is_file() or not tokenizer.is_file():
        raise OSError("run python -m backend.language.similar first")
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 1  # more is not faster for texts this short
    options.enable_cpu_mem_arena = False
    # The file is optimized already, so doing it again would only slow down the start.
    options.graph_optimization_level = onnxruntime.GraphOptimizationLevel.ORT_DISABLE_ALL
    session = onnxruntime.InferenceSession(str(model), options, providers=["CPUExecutionProvider"])
    reader = Tokenizer.from_file(str(tokenizer))
    reader.no_padding()  # its file fills each text up to 128 tokens, which would count as words here
    return reader, session


def group(name):
    """One group of examples from form_labels.json, as (their kinds, their texts)."""
    pairs = [(kind, text) for kind, texts in LABELS[name].items() for text in texts]
    return [k for k, _ in pairs], [t for _, t in pairs]


def fingerprint(texts):
    """Shows whether the examples changed since their numbers were saved."""
    return hashlib.sha256(json.dumps(texts).encode()).hexdigest()


def numbers(model, texts):
    """One row of numbers for each text. One at a time, because in its compact form the model
    gives slightly different numbers when texts share a batch."""
    import numpy as np
    tokenizer, session = model
    rows = []
    for text in texts:
        ids = tokenizer.encode(text[:400]).ids
        ids = np.array([ids if len(ids) <= LONGEST else [*ids[:LONGEST - 1], ids[-1]]], dtype=np.int64)
        given = {"input_ids": ids, "attention_mask": np.ones_like(ids), "token_type_ids": np.zeros_like(ids)}
        [states, *_] = session.run(None, {i.name: given[i.name] for i in session.get_inputs()})
        mean = states[0].mean(0)
        rows.append(mean / np.linalg.norm(mean))
    return np.array(rows, dtype=np.float32)


# ---------- Numbers that were calculated before ----------
# The extension keeps the numbers of the user's facts on the device and sends them along, so
# that a long list of facts is not calculated again for every form. Nothing is kept here.

MANY = 50  # fewer are calculated again faster than they are saved
MADE_BY = "L12en:"  # change this with the model, so that numbers of another one are not used

_known = ContextVar("known", default=None)


def pack(rows, small=True):
    """The numbers as text. The small form is good enough for finding facts."""
    import numpy as np
    rows = np.round(rows * 127).astype(np.int8) if small else rows.astype(np.float16)
    return MADE_BY + base64.b64encode(rows.tobytes()).decode()


def unpack(text, small=True):
    """The reverse of pack()."""
    import numpy as np
    maker, _, text = text.rpartition(":")
    if f"{maker}:" != MADE_BY:
        raise ValueError("made by another model")
    rows = np.frombuffer(base64.b64decode(text), dtype=np.int8 if small else np.float16).reshape(-1, 384).astype(np.float32)
    return rows / np.maximum(np.linalg.norm(rows, axis=1, keepdims=True), 1e-6)


@contextmanager
def remembering(known):
    """Use these numbers ({text: packed}) inside the with block. Gives a dictionary that then
    holds the new ones, if they are many."""
    new = {}
    token = _known.set((known, new))
    try:
        yield new
    finally:
        _known.reset(token)
        if len(new) < MANY:
            new.clear()


def numbers_of(texts):
    """One row of numbers for each text, calculated only for those that are not known yet."""
    import numpy as np
    known, new = _known.get() or ({}, {})
    rows = {}
    for text in dict.fromkeys(texts):
        if text in known:
            try:
                rows[text] = unpack(known[text])[0]
            except (ValueError, IndexError):
                pass  # damaged, so calculate it again
    if missing := [t for t in dict.fromkeys(texts) if t not in rows]:
        for text, row in zip(missing, numbers(_model, missing)):
            rows[text], new[text] = row, pack(row)
    return np.array([rows[t] for t in texts])


# ---------- Comparing ----------

def closeness(texts, others):
    """How similar each text is to each of the others, as a list of rows."""
    if _model is None or not texts or not others:
        return None
    return (numbers(_model, texts) @ numbers_of(others).T).tolist()


def pairs(texts, most=30):
    """The positions of texts that may mean the same, the most similar ones first."""
    if _model is None or len(texts) < 2:
        return []
    known = numbers_of(texts)
    scores = known @ known.T
    found = [(float(scores[a][b]), a, int(b)) for a in range(len(texts))
             for b in (scores[a] >= SAME).nonzero()[0] if b > a]
    return [(a, b) for _, a, b in sorted(found, reverse=True)[:most]]


def ranking(text, name):
    """[(closeness, kind)], best first."""
    kinds, known = _examples[name]
    best = {}
    for kind, score in zip(kinds, (numbers(_model, [text]) @ known.T)[0].tolist()):
        best[kind] = max(score, best.get(kind, -1))
    return sorted(((score, kind) for kind, score in best.items()), reverse=True)


def clear_kind(text, name="examples"):
    """The kind of the most similar example, or None if that is not clear."""
    if _model is None or not text.strip():
        return None
    (first, kind), (second, _), *_ = ranking(text, name)
    return kind if first >= KNOWN and first - second >= MARGIN else None


def maybe_private(text):
    """Whether a question is about as close to self-identification as to anything else."""
    if _model is None or not text.strip():
        return False
    ranked = ranking(text, "examples")
    score = next(s for s, kind in ranked if kind == "self_identification")
    return score >= KNOWN and ranked[0][0] - score < MARGIN


# ---------- Setting up ----------

def set_up():
    """Get the model files, check that they arrived intact, and save the numbers of the examples."""
    import urllib.request
    FILES.mkdir(exist_ok=True)
    for name, checksum in CHECKSUMS.items():
        path = FILES / Path(name).name
        if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == checksum:
            continue
        print(f"Getting {path.name}…")
        with urllib.request.urlopen(SOURCE + name, timeout=300) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != checksum:
            raise SystemExit(f"error: {path.name} did not arrive intact")
        path.write_bytes(data)
    model = open_model()
    saved = {}
    for name in ("examples", "file_examples"):
        _, texts = group(name)
        saved[name] = {"of": fingerprint(texts), "numbers": pack(numbers(model, texts), small=False)}
    EXAMPLES.write_text(json.dumps(saved) + "\n", encoding="utf-8")
    print("Ready.")


if __name__ == "__main__":
    set_up()

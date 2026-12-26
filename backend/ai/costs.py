"""Counts what the model costs, and keeps every page of a form within its limit.

The limit grows with what the page asks. A call that could go over it is not made: chat() raises
LimitReached, and the caller asks for less. docs/ai-and-costs.md explains the numbers.
"""
import hashlib
import json
import threading
import time
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass

from openai.lib._pydantic import to_strict_json_schema

from backend.settings import AppError, in_dev_mode, provider, settings

LIKELY = 0.3  # the part of the allowed output that is usually enough


class LimitReached(AppError):
    """The call could cost more than what is left for this page, so it was not made."""

    def __init__(self, detail):
        """Nothing about costs is shown in prod mode."""
        super().__init__("This page has more questions than ApplyPorter can answer at once.", detail)


def left_out():
    """Why a field stays blank when the page reached its limit."""
    return ("Skipped to stay within the cost limit for this page" if in_dev_mode()
            else "Left out, because this page has many questions")


@dataclass
class Spending:
    """What one page has cost so far, and what it may cost."""
    calls: int = 0
    dollars: float = 0.0
    held: float = 0.0  # dollars that calls still running may cost at most
    tokens_in: int = 0
    tokens_reused: int = 0  # the part of tokens_in that came from OpenAI's cache
    tokens_out: int = 0
    limited: bool = False  # filling in a page is, reading a resume is not
    most: float | None = None  # cents, if the limit does not depend on the page
    # The rest is about the whole page, which can take more than one request.
    before: float = 0.0  # dollars that the page cost in earlier requests
    questions: int = 0  # factual questions that the model got
    drafts: int = 0  # drafts that the model was asked for
    pages: bool = False  # whether more pages of the application are likely to need the model

    @property
    def limit(self):
        """The most that the page may cost, in dollars, or None. It grows with what the page
        asks, up to max_cents."""
        config = settings()["openai"]
        if not self.limited or provider() != "openai" or not config["max_cents"]:
            return None
        if self.most is not None:
            return self.most / 100
        return min(config["max_cents"], config["cents_per_page"] + config["cents_per_question"] *
                   self.questions + config["cents_per_draft"] * self.drafts) / 100

    @property
    def left(self):
        """The dollars that may still be spent on the page, or None if there is no limit."""
        return None if self.limit is None else self.limit - self.before - self.dollars - self.held


_spending = ContextVar("spending", default=None)  # of the request that is being answered
_counting = threading.Lock()  # some calls run at the same time
_saved = {}  # hash of a shared part -> until when OpenAI has it ready for reuse


@contextmanager
def spending(**page):
    """Add up what the calls inside the with block cost, and make none that could go over
    the limit of the page."""
    total = Spending(**page)
    token = _spending.set(total)
    try:
        yield total
    finally:
        _spending.reset(token)


@contextmanager
def asking(questions=0, drafts=0):
    """Raise the limit of the page for what the model gets inside the with block. If the call
    was not made, the limit goes back."""
    total = _spending.get()
    if total is None:
        yield
        return
    total.questions += questions
    total.drafts += drafts
    calls = total.calls
    try:
        yield
    except LimitReached:
        if total.calls == calls:
            total.questions -= questions
            total.drafts -= drafts
        raise


def current():
    """The Spending of the request that is being answered, or None."""
    return _spending.get()


# ---------- Prices ----------

def prices(tier):
    """Dollars per million tokens: (in, saved, reused, out). Flex costs half."""
    return [p / 2 if tier == "flex" else p for p in settings()["openai"]["price"]]


def reuses():
    """Whether OpenAI should keep the profile. That costs extra, so only if more pages follow."""
    total = _spending.get()
    return settings()["openai"]["cache"] != "off" and (total is None or total.pages)


def estimate(task, data, answer_type, shared):
    """What a call costs in dollars: its text, each token of the answer; and a key for its
    shared part. Texts take about 4 bytes for each token, so 3.8 is on the safe side.
    """
    config = settings()["openai"]
    full, save, reuse, out = prices("flex" if config["flex"] == "yes" else "default")
    schema = json.dumps(to_strict_json_schema(answer_type))
    start = "\n".join(shared) + ("" if task else schema)
    rest = task + data + (schema if task else "")
    key = hashlib.sha256(start.encode()).digest()
    if reuses() and len(start) > 5000:  # shorter texts are not saved
        full_start = reuse if _saved.get(key, 0) > time.monotonic() else save
    else:
        full_start = full
    text = (len(start.encode()) * full_start + len(rest.encode()) * full) / 3.8
    return text / 1e6, out / 1e6, key


def allowed_output(text_cost, out_price, output):
    """How many tokens the answer may take with the money that is left, at most output."""
    total = _spending.get()
    if total is None or total.left is None:
        return output
    allowed = int((total.left - text_cost) / out_price)
    if allowed < max(LIKELY * output, 16):
        raise LimitReached("This would cost more than the limit for this page (see max_cents in "
                           "applyporter.config).")
    return min(output, allowed)


@contextmanager
def reserved(text_cost, out_price, output):
    """Set aside the most that a call can cost while it runs, so that calls at the same time stay within
    the limit together. Gives the tokens that the answer may take."""
    total = _spending.get()
    with _counting:
        output = allowed_output(text_cost, out_price, output)
        most = text_cost + output * out_price
        if total:
            total.held += most
    try:
        yield output
    finally:
        if total:
            with _counting:
                total.held -= most


def count(usage, price):
    """Add a finished call to the Spending of the request."""
    total = _spending.get()
    if total is None:
        return
    details = usage.input_tokens_details
    reused = getattr(details, "cached_tokens", 0) or 0
    saved = getattr(details, "cache_write_tokens", 0) or 0
    amounts = (usage.input_tokens - reused - saved, saved, reused, usage.output_tokens)
    with _counting:
        total.calls += 1
        total.dollars += sum(a * p for a, p in zip(amounts, price)) / 1e6
        total.tokens_in += usage.input_tokens
        total.tokens_reused += reused
        total.tokens_out += usage.output_tokens


def note_reuse(usage, key):
    """Remember that OpenAI now has this shared part ready, which makes the next call cheaper."""
    details = usage.input_tokens_details
    if details.cached_tokens or getattr(details, "cache_write_tokens", 0):
        _saved[key] = time.monotonic() + (1500 if settings()["openai"]["cache"] == "30m" else 42000)

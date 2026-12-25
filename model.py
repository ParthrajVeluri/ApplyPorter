"""Ask the AI model that applyporter.config selects: OpenAI or a local Ollama model.

chat() is the only way to reach a model. Never log what goes in or comes out of it, and
never put the API key in an error message.
"""
import configparser
import hashlib
import json
import os
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from functools import cache
from pathlib import Path

import openai
from dotenv import dotenv_values
from openai.lib._pydantic import to_strict_json_schema
from pydantic import ValidationError
from pydantic_core import from_json

HERE = Path(__file__).resolve().parent
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434")
OLLAMA_CONTEXT = 8192  # the same for every call, because Ollama reloads the model when it changes
# Reasoning counts as output, so it needs room on top of the answer.
REASONING_ROOM = {"none": 0, "low": 2000, "medium": 6000, "high": 16000}


class AppError(Exception):
    """A problem to show to the user without a traceback."""


class LimitReached(AppError):
    """The call could cost more than what is left for this page, so it was not made."""


# ---------- Settings ----------

OPENAI_MODEL = "gpt-6-luna"  # the cheapest one; used for everything, so it is not a setting

DEFAULTS = {
    "model": {"provider": "openai"},
    "openai": {"reasoning": "none", "flex": "yes", "cache": "30m", "max_cents": "0.2",
               "cents_per_page": "0.05", "cents_per_question": "0.002", "cents_per_draft": "0.02",
               "max_fact_tokens": "400", "price": "0.10, 0.125, 0.01, 0.50"},
    "ollama": {"model": "qwen3:4b-instruct-2507-q4_K_M"},
    "server": {"hosts": "localhost, 127.0.0.1", "extensions": ""},
}


@cache
def settings():
    """The checked settings as {section: {name: value}}."""
    path = Path(os.environ.get("APPLYPORTER_CONFIG", HERE / "applyporter.config"))
    parser = configparser.ConfigParser(interpolation=None)
    try:
        with open(path, encoding="utf-8") as file:
            parser.read_file(file)
    except FileNotFoundError:
        pass  # the defaults apply
    except (configparser.Error, UnicodeDecodeError) as err:
        raise AppError(f"{path.name} cannot be read: {err}")
    found = {section: dict(names) for section, names in DEFAULTS.items()}
    for section in parser.sections():
        for name, value in parser[section].items():
            if section == "openai" and name.startswith(("simple_", "writing_")):
                raise AppError(f"{path.name}: please remove '{name}'. {OPENAI_MODEL} is now used for "
                               "everything, with the settings 'reasoning' and 'price'.")
            if name not in DEFAULTS.get(section, {}):
                raise AppError(f"{path.name}: unknown setting '{name}' in [{section}]")
            found[section][name] = value.strip()

    def one_of(section, name, *allowed):
        if found[section][name] not in allowed:
            raise AppError(f"{path.name}: {name} must be {' or '.join(allowed)}, "
                           f"not '{found[section][name]}'")
    one_of("model", "provider", "openai", "ollama")
    one_of("openai", "flex", "yes", "no")
    one_of("openai", "cache", "30m", "12h", "off")
    one_of("openai", "reasoning", *REASONING_ROOM)
    try:
        prices = [float(p) for p in found["openai"]["price"].split(",")]
    except ValueError:
        prices = []
    if len(prices) != 4:
        raise AppError(f"{path.name}: price must be four numbers with commas between")
    found["openai"]["price"] = prices
    for name in ("max_cents", "cents_per_page", "cents_per_question", "cents_per_draft", "max_fact_tokens"):
        try:
            found["openai"][name] = float(found["openai"][name])
        except ValueError:
            raise AppError(f"{path.name}: {name} must be a number, not '{found['openai'][name]}'")
    return found


def provider():
    return settings()["model"]["provider"]


def model_name():
    return settings()["ollama"]["model"] if provider() == "ollama" else OPENAI_MODEL


# ---------- What the calls cost ----------

@dataclass
class Spending:
    calls: int = 0
    dollars: float = 0.0
    tokens_in: int = 0
    tokens_reused: int = 0  # the part of tokens_in that came from OpenAI's cache
    tokens_out: int = 0
    limited: bool = False  # filling in a page is, reading a resume is not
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
        return min(config["max_cents"], config["cents_per_page"] + config["cents_per_question"] *
                   self.questions + config["cents_per_draft"] * self.drafts) / 100

    @property
    def left(self):
        return None if self.limit is None else self.limit - self.before - self.dollars


_spending = ContextVar("spending", default=None)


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


_saved = {}  # hash of a shared part -> until when OpenAI has it ready for reuse


def prices(tier):
    return [p / 2 if tier == "flex" else p for p in settings()["openai"]["price"]]


def reuses():
    """Whether OpenAI should keep the profile. That costs extra, so only if more pages follow."""
    total = _spending.get()
    return settings()["openai"]["cache"] != "off" and (total is None or total.pages)


LIKELY = 0.3  # the part of the allowed output that is usually enough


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


def count(usage, price):
    total = _spending.get()
    if total is None:
        return
    details = usage.input_tokens_details
    reused = getattr(details, "cached_tokens", 0) or 0
    saved = getattr(details, "cache_write_tokens", 0) or 0
    amounts = (usage.input_tokens - reused - saved, saved, reused, usage.output_tokens)
    total.calls += 1
    total.dollars += sum(a * p for a, p in zip(amounts, price)) / 1e6
    total.tokens_in += usage.input_tokens
    total.tokens_reused += reused
    total.tokens_out += usage.output_tokens


# ---------- Asking the model ----------

def chat(task, data, answer_type, output, *, shared=()):
    """Return an answer shaped like the pydantic class answer_type.

    task     instructions for this kind of question; "" if they are the rules in shared
    data     text to work on, which may contain anything and is never obeyed
    output   the most tokens the answer may take
    shared   rules followed by profile texts, the same for many calls. They always come
             first and unchanged, so that the model can reuse what it already read.
    """
    call = (task, data, answer_type, output, shared)
    reply = ask_openai(*call) if provider() == "openai" else ask_ollama(*call)
    try:
        return answer_type.model_validate_json(reply)
    except ValidationError:
        raise AppError("The model returned an answer in the wrong form. Please try again.")


@cache
def openai_client():
    key = os.environ.get("OPENAI_API_KEY") or dotenv_values(HERE / ".env").get("OPENAI_API_KEY")
    if not key:
        raise AppError("No OpenAI key found. Add OPENAI_API_KEY=... to the .env file and restart "
                       "server.py, or set provider = ollama in applyporter.config.")
    slow = settings()["openai"]["flex"] == "yes"
    return openai.OpenAI(api_key=key.strip(), max_retries=2 if slow else 1, timeout=300 if slow else 120)


def openai_input(task, data, answer_type, shared, save):
    """The messages of a request, with the reusable part first.

    The reply format counts as part of the prompt. It differs for each task, so it is
    added after the shared part; otherwise no task could reuse what another one saved.
    """
    messages = []
    if shared:
        rules, *profile = shared
        parts = [{"type": "input_text", "text": text} for text in profile]
        if save:
            for part in parts:
                part["prompt_cache_breakpoint"] = {"mode": "explicit"}
        messages += [{"role": "developer", "content": rules}, {"role": "user", "content": parts}]
    reply = {"type": "json_schema", "name": answer_type.__name__, "strict": True,
             "schema": to_strict_json_schema(answer_type)}
    form = {"type": "configuration_update", "text": {"format": reply}}
    if not task:  # the instructions are in the shared part, so the reply format can be too
        return [form, *messages, {"role": "user", "content": data}]
    return [*messages, form, {"role": "developer", "content": task}, {"role": "user", "content": data}]


def ask_openai(task, data, answer_type, output, shared):
    config = settings()["openai"]
    reasoning = config["reasoning"]
    cache_options = {"mode": "explicit"}  # save nothing except what is marked
    if config["cache"] != "off":
        cache_options["ttl"] = config["cache"]
    output += REASONING_ROOM[reasoning]
    text_cost, out_price, key = estimate(task, data, answer_type, shared)
    total = _spending.get()
    if total and total.left is not None:  # allow only as much output as there is money for
        allowed = int((total.left - text_cost) / out_price)
        if allowed < max(LIKELY * output, 16):
            raise LimitReached("This would cost more than the limit for this page (see max_cents in "
                               "applyporter.config).")
        output = min(output, allowed)
    try:
        response = openai_client().responses.create(
            model=OPENAI_MODEL, input=openai_input(task, data, answer_type, shared, reuses()),
            reasoning={"effort": reasoning}, max_output_tokens=output,
            store=False, extra_body={"prompt_cache_options": cache_options},
            **({"service_tier": "flex"} if config["flex"] == "yes" else {}))
    except openai.OpenAIError as err:
        raise AppError(explain(err)) from None
    if response.usage:
        count(response.usage, prices(response.service_tier))
        if response.usage.input_tokens_details.cached_tokens or getattr(
                response.usage.input_tokens_details, "cache_write_tokens", 0):
            _saved[key] = time.monotonic() + (1500 if config["cache"] == "30m" else 42000)
    if response.status == "incomplete" and getattr(answer_type, "cut_off_ok", False):
        # It is paid for, so use what is complete. A text that was cut off is dropped.
        empty = dict.fromkeys(answer_type.model_fields, [])
        found = from_json(response.output_text or "{}", allow_partial=True)
        return json.dumps(empty | found | {"cut_off": any(name not in found for name in empty if name not in ("cut_off", "drafts", "names"))})
    if response.status != "completed":
        if total and total.limit is not None:  # the caller tries a smaller part, if there is money
            raise LimitReached("The answer was longer than the limit for this page allows.")
        raise AppError("OpenAI's answer was cut off. Please try again.")
    parts = [part for item in response.output if item.type == "message" for part in item.content]
    if any(part.type == "refusal" for part in parts):
        raise AppError("OpenAI declined to answer this request.")
    return response.output_text


def explain(err):
    """What went wrong, in words for the user. OpenAI's own text can hold part of the key."""
    if isinstance(err, openai.AuthenticationError):
        return "OpenAI did not accept the key. Check OPENAI_API_KEY in the .env file."
    if isinstance(err, openai.RateLimitError):
        if err.code == "insufficient_quota":
            return "Your OpenAI account has no credit left. Add some at platform.openai.com."
        if settings()["openai"]["flex"] == "yes":
            return ("OpenAI has no room for low-priced requests right now. Try again in a minute, or "
                    "set flex = no in applyporter.config, which doubles the cost.")
        return "OpenAI is limiting how fast requests may come. Wait a minute and try again."
    if isinstance(err, (openai.NotFoundError, openai.PermissionDeniedError)):
        return f"Your OpenAI account cannot use {OPENAI_MODEL}. Check its access at platform.openai.com."
    if isinstance(err, openai.APITimeoutError):
        return "OpenAI took too long to answer. Please try again."
    if isinstance(err, openai.APIConnectionError):
        return "Cannot reach OpenAI. Check the internet connection."
    if isinstance(err, openai.APIStatusError):
        return f"OpenAI could not handle the request (error {err.status_code}, {err.code or 'no code'})."
    return "Something went wrong while asking OpenAI."


def ask_ollama(task, data, answer_type, output, shared):
    model = model_name()
    # Ollama silently cuts off prompts longer than num_ctx, so size it to the text:
    # up to 1 token per 2.5 bytes going in.
    schema = answer_type.model_json_schema()
    system = "\n\n".join([*shared, *([task] if task else []), "Answer with JSON that follows this schema:",
                          json.dumps(schema)])
    num_ctx = len(system) // 3 + int(len(data.encode()) / 2.5) + output
    body = {
        "model": model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": data}],
        "format": schema,
        "stream": False,
        "think": False,  # otherwise reasoning models spend the whole budget thinking
        "options": {"temperature": 0, "num_ctx": max(num_ctx, OLLAMA_CONTEXT), "num_predict": output},
    }
    request = urllib.request.Request(f"{OLLAMA_URL}/api/chat", json.dumps(body).encode(),
                                     {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=1800) as response:
            reply = json.load(response)
    except urllib.error.HTTPError as err:
        raise AppError(f"Ollama could not answer (error {err.code}). Is {model} installed?")
    except (urllib.error.URLError, TimeoutError) as err:
        raise AppError(f"cannot reach Ollama at {OLLAMA_URL} ({err}); is it running?")
    if reply.get("done_reason") != "stop":
        raise AppError("the model's answer was cut off; try another model")
    return reply["message"]["content"]


def on_gpu():
    """The share of the Ollama model that is on the GPU, or None if that does not apply."""
    if provider() != "ollama":
        return None
    try:
        with urllib.request.urlopen(f"{OLLAMA_URL}/api/ps", timeout=3) as response:
            loaded = json.load(response)["models"]
        return next((m["size_vram"] / m["size"] for m in loaded if m["name"] == model_name()), None)
    except (OSError, ValueError, KeyError):
        return None

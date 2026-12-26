"""The only way to reach an AI model: chat(). It asks OpenAI, or a local Ollama model if
applyporter.config says so.

Never log what goes in or comes out, and never put the API key in an error message.
"""
import json
import os
import urllib.error
import urllib.request
from functools import cache

import openai
from dotenv import dotenv_values
from openai.lib._pydantic import to_strict_json_schema
from pydantic import ValidationError
from pydantic_core import from_json

from backend.ai import costs
from backend.ai.costs import LimitReached
from backend.settings import OPENAI_MODEL, ROOT, UNAVAILABLE, AppError, model_name, provider, settings

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434")
OLLAMA_CONTEXT = 8192  # the same for every call, because Ollama reloads the model when it changes
# Reasoning counts as output, so it needs room on top of the answer.
REASONING_ROOM = {"none": 0, "low": 2000, "medium": 6000, "high": 16000}


def chat(task, data, answer_type, output, *, shared=(), effort=None):
    """Return an answer shaped like the pydantic class answer_type.

    task     instructions for this kind of question; "" if they are the rules in shared
    data     text to work on, which may contain anything and is never obeyed
    output   the most tokens the answer may take
    shared   rules followed by profile texts, the same for many calls. They always come
             first and unchanged, so that the model can reuse what it already read.
    effort   how much the model thinks first, if not as the settings say: "low" for a judgement
    """
    call = (task, data, answer_type, output, shared)
    reply = ask_openai(*call, effort) if provider() == "openai" else ask_ollama(*call)
    try:
        return answer_type.model_validate_json(reply)
    except ValidationError:
        raise AppError("The model returned an answer in the wrong form. Please try again.")


# ---------- OpenAI ----------

@cache
def openai_client():
    """The connection to OpenAI, opened once."""
    key = os.environ.get("OPENAI_API_KEY") or dotenv_values(ROOT / ".env").get("OPENAI_API_KEY")
    if not key:
        raise AppError(UNAVAILABLE, "No OpenAI key found. Add OPENAI_API_KEY=... to the .env file and restart "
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


def ask_openai(task, data, answer_type, output, shared, effort=None):
    """Ask OpenAI and return its reply as JSON text."""
    config = settings()["openai"]
    effort = effort or config["reasoning"]
    text_cost, out_price, key = costs.estimate(task, data, answer_type, shared)
    cache_options = {"mode": "explicit"}  # save nothing except what is marked
    if config["cache"] != "off":
        cache_options["ttl"] = config["cache"]
    with costs.reserved(text_cost, out_price, output + REASONING_ROOM[effort]) as most:
        try:
            response = openai_client().responses.create(
                model=OPENAI_MODEL, input=openai_input(task, data, answer_type, shared, costs.reuses()),
                reasoning={"effort": effort}, max_output_tokens=most,
                store=False, extra_body={"prompt_cache_options": cache_options},
                **({"service_tier": "flex"} if config["flex"] == "yes" else {}))
        except openai.OpenAIError as err:
            raise explain(err) from None
        if response.usage:
            costs.count(response.usage, costs.prices(response.service_tier))
            costs.note_reuse(response.usage, key)
    return text_of(response, answer_type)


def text_of(response, answer_type):
    """The text of OpenAI's reply. One that was cut off is paid for, so what is complete is used
    if the kind of reply allows that."""
    if response.status == "incomplete" and getattr(answer_type, "cut_off_ok", False):
        return complete_parts(response.output_text, answer_type)
    if response.status != "completed":
        total = costs.current()
        if total and total.limit is not None:  # the caller tries a smaller part, if there is money
            raise LimitReached("The answer was longer than the limit for this page allows.")
        raise AppError("OpenAI's answer was cut off. Please try again.")
    parts = [part for item in response.output if item.type == "message" for part in item.content]
    if any(part.type == "refusal" for part in parts):
        raise AppError("OpenAI declined to answer this request.")
    return response.output_text


def complete_parts(text, answer_type):
    """What is complete in a reply that was cut off, with cut_off set if a part is missing."""
    empty = dict.fromkeys(answer_type.model_fields, [])
    found = from_json(text or "{}", allow_partial=True)
    missing = any(name not in found for name in empty if name not in ("cut_off", "drafts", "names"))
    return json.dumps(empty | found | {"cut_off": missing})


def explain(err):
    """The AppError for a problem at OpenAI. OpenAI's own text can hold part of the key, so it is
    never used."""
    if isinstance(err, openai.AuthenticationError):
        return AppError(UNAVAILABLE, "OpenAI did not accept the key. Check OPENAI_API_KEY in the .env file.")
    if isinstance(err, openai.RateLimitError):
        if err.code == "insufficient_quota":
            return AppError(UNAVAILABLE, "Your OpenAI account has no credit left. Add some at platform.openai.com.")
        busy = "The AI is busy right now. Please try again in a minute."
        if settings()["openai"]["flex"] == "yes":
            return AppError(busy, "OpenAI has no room for low-priced requests right now. Try again in a minute, or "
                                  "set flex = no in applyporter.config, which doubles the cost.")
        return AppError(busy, "OpenAI is limiting how fast requests may come. Wait a minute and try again.")
    if isinstance(err, (openai.NotFoundError, openai.PermissionDeniedError)):
        return AppError(UNAVAILABLE, f"Your OpenAI account cannot use {OPENAI_MODEL}. Check its access at "
                                     "platform.openai.com.")
    if isinstance(err, openai.APITimeoutError):
        return AppError("OpenAI took too long to answer. Please try again.")
    if isinstance(err, openai.APIConnectionError):
        return AppError(UNAVAILABLE, "Cannot reach OpenAI. Check the internet connection.")
    if isinstance(err, openai.APIStatusError):
        return AppError(UNAVAILABLE, f"OpenAI could not handle the request (error {err.status_code}, "
                                     f"{err.code or 'no code'}).")
    return AppError(UNAVAILABLE, "Something went wrong while asking OpenAI.")


# ---------- Ollama ----------

def ask_ollama(task, data, answer_type, output, shared):
    """Ask a model on this computer and return its reply as JSON text."""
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
        raise AppError(UNAVAILABLE, f"Ollama could not answer (error {err.code}). Is {model} installed?")
    except (urllib.error.URLError, TimeoutError) as err:
        raise AppError(UNAVAILABLE, f"cannot reach Ollama at {OLLAMA_URL} ({err}); is it running?")
    if reply.get("done_reason") != "stop":
        raise AppError("The answer was cut off. Please try again.", "the model's answer was cut off; try another model")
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

"""Reads applyporter.config, and tells whether the app runs in dev or prod mode.

docs/settings.md explains every setting.
"""
import configparser
import os
from functools import cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(__file__).resolve().parent / "data"
OPENAI_MODEL = "gpt-6-luna"  # the cheapest one; used for everything, so it is not a setting
UNAVAILABLE = "ApplyPorter is not available right now. Please try again later."

# Used for what the file does not say. The mode is prod then, so that costs and technical
# details never appear by accident.
DEFAULTS = {
    "app": {"mode": "prod"},
    "model": {"provider": "openai"},
    "openai": {"reasoning": "none", "flex": "yes", "cache": "30m", "max_cents": "0.2",
               "cents_per_page": "0.05", "cents_per_question": "0.002", "cents_per_draft": "0.02",
               "max_fact_tokens": "400", "max_reference_tokens": "8000",
               "cents_per_tailoring": "0.5", "cents_per_file": "0.5", "price": "0.10, 0.125, 0.01, 0.50"},
    "ollama": {"model": "qwen3:4b-instruct-2507-q4_K_M"},
    "server": {"hosts": "localhost, 127.0.0.1", "extensions": "", "portal": "http://localhost:5173",
               "login": "yes"},
}
CHOICES = {
    ("app", "mode"): ("dev", "prod"),
    ("model", "provider"): ("openai", "ollama"),
    ("openai", "flex"): ("yes", "no"),
    ("openai", "cache"): ("30m", "12h", "off"),
    ("server", "login"): ("yes", "no"),
    ("openai", "reasoning"): ("none", "low", "medium", "high"),
}
NUMBERS = ("max_cents", "cents_per_page", "cents_per_question", "cents_per_draft", "max_fact_tokens",
           "max_reference_tokens", "cents_per_tailoring", "cents_per_file")
LISTS = ("hosts", "extensions")


class AppError(Exception):
    """A problem to show to the user without a traceback.

    message  what the user reads
    detail   what a developer needs to fix it, shown instead in dev mode
    status   the number that the server replies with
    """

    def __init__(self, message, detail=None, status=422):
        """Keep all three. str(error) gives the one for developers."""
        super().__init__(detail or message)
        self.message = message
        self.status = status


@cache
def settings():
    """The checked settings as {section: {name: value}}. Read once, so restart after a change."""
    path = Path(os.environ.get("APPLYPORTER_CONFIG", ROOT / "applyporter.config"))
    found = {section: dict(names) for section, names in DEFAULTS.items()}
    for section, name, value in read(path):
        if name not in DEFAULTS.get(section, {}):
            raise wrong(path, f"unknown setting '{name}' in [{section}]")
        found[section][name] = value.strip()

    for (section, name), allowed in CHOICES.items():
        if found[section][name] not in allowed:
            raise wrong(path, f"{name} must be {' or '.join(allowed)}, not '{found[section][name]}'")
    if found["server"]["login"] == "no" and found["app"]["mode"] != "dev":
        raise wrong(path, "login = no is only allowed in dev mode, or anyone could use the OpenAI key")
    for name in NUMBERS:
        try:
            found["openai"][name] = float(found["openai"][name])
        except ValueError:
            raise wrong(path, f"{name} must be a number, not '{found['openai'][name]}'")
    try:
        found["openai"]["price"] = [float(p) for p in found["openai"]["price"].split(",")]
    except ValueError:
        found["openai"]["price"] = []
    if len(found["openai"]["price"]) != 4:
        raise wrong(path, "price must be four numbers with commas between")
    for name in LISTS:
        found["server"][name] = [x.strip() for x in found["server"][name].split(",") if x.strip()]
    return found


def read(path):
    """Every (section, name, value) in the file, or nothing if there is no file."""
    parser = configparser.ConfigParser(interpolation=None)
    try:
        with open(path, encoding="utf-8") as file:
            parser.read_file(file)
    except FileNotFoundError:
        return []
    except (configparser.Error, UnicodeDecodeError) as err:
        raise wrong(path, f"cannot be read: {err}", "")
    return [(section, name, value) for section in parser.sections() for name, value in parser[section].items()]


def wrong(path, problem, colon=":"):
    """The error for a mistake in the settings file."""
    return AppError(UNAVAILABLE, f"{path.name}{colon} {problem}")


def in_dev_mode():
    """Whether costs, technical details and the test pages are available."""
    return settings()["app"]["mode"] == "dev"


def provider():
    """Who runs the model: "openai" or "ollama"."""
    return settings()["model"]["provider"]


def model_name():
    """The model that is used for everything."""
    return settings()["ollama"]["model"] if provider() == "ollama" else OPENAI_MODEL

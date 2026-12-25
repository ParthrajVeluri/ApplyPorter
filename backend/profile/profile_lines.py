"""The profile as numbered lines, as the model sees it.

The model points to line numbers instead of quoting, so it cannot invent a quote.
"""
from backend.ai.prompts import RULES
from backend.language.text import strings, words
from backend.profile.facts import relevant


def profile_lines(profile, questions=()):
    """The profile without private facts, which no model may see. If there are many facts, only
    those that fit the questions. Short items of a list, such as skills or courses, share one
    line, because every line costs extra."""
    short = {}
    for name, value in strings(profile.resume):
        entry, bracket, _ = name.rpartition("[")
        if bracket and name.endswith("]") and len(words(value)) <= 8 and not name.startswith("contact."):
            short.setdefault(entry, []).append(value)
        else:
            short[name] = [value]
    lines = {f"R{i}": (name, ", ".join(values)) for i, (name, values) in enumerate(short.items(), 1)}
    for i, fact in enumerate(relevant(profile.facts, questions), 1):
        lines[f"F{i}"] = (fact.topic, fact.value)
    return lines


def shared(lines):
    """The start of every prompt, the same for all tasks so that the model can reuse it.

    Never add anything that changes between calls. Facts are a separate text, so that a new
    fact does not make the model read the resume again.
    """
    facts = "\n".join(f"{key} {name}: {value}" for key, (name, value) in lines.items() if key[0] == "F")
    return [RULES, "RESUME\n" + show_resume(lines), *(["EXTRA FACTS\n" + facts] if facts else [])]


def show_resume(lines):
    """The resume lines under a heading for each entry, which takes far less text than
    repeating the entry's name on every line."""
    text, last = [], None
    for key, (name, value) in lines.items():
        if key[0] != "R":
            continue
        entry, dot, part = name.partition(".")
        if not dot:  # a value directly in a list, such as skills[3]
            entry, part = name.partition("[")[0], ""
        if entry != last:
            text.append(f"# {entry}")
            last = entry
        part = part.partition("[")[0]
        text.append(f"{key} {part + ': ' if part else ''}{value}")
    return "\n".join(text)


def cited(lines, references):
    """The numbers of the lines that the model points to. It sometimes gives a line's name, or
    only the digits of a resume line."""
    names = {name: key for key, (name, _) in lines.items() if key[0] == "R"}
    refs = (ref.strip() for ref in references)
    keys = (names.get(ref) or (f"R{ref}" if ref.isdecimal() else ref) for ref in refs)
    return [key for key in dict.fromkeys(keys) if key in lines]


def describe(lines, keys):
    """The cited lines in words for the user."""
    return [f"Resume: {lines[key][1]}" if key[0] == "R"
            else f"Extra fact: {lines[key][0]}: {lines[key][1]}" for key in keys]

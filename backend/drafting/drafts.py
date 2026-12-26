"""Drafts for opinion questions, such as "Why do you want to work here?".

A draft is never rewritten. The user reviews it, and draft_warnings.py marks sentences that may
be made up. The model writes the numbers of the profile lines after each sentence, so that it
writes from them, and so that the user can compare.
"""
import json
import re

from nltk.tokenize.punkt import PunktParameters, PunktSentenceTokenizer

from backend.ai import model
from backend.ai.costs import asking, left_out, LimitReached
from backend.ai.prompts import DRAFT_PROMPT
from backend.ai.replies import Drafts
from backend.drafting.draft_warnings import draft_warnings, known_word, names_in
from backend.filling.form import Answer, Sentence
from backend.language.english import check_english
from backend.language.labels import WORDS
from backend.language.text import mentions, phrase, words
from backend.profile.profile_lines import cited, describe, profile_lines, shared

MAX_POSTING = 4000  # characters of the job page used for drafts
MAX_PAGE_TOP = 500  # characters of it used for factual answers, mainly the job's location
WORDS_OF_DRAFT = 200  # on average
LINE_OF_TEXT = 40  # words for a box with one line

KNOWN_ENDINGS = PunktParameters()
KNOWN_ENDINGS.abbrev_types.update(WORDS["abbreviation"])  # "B.A." does not end a sentence
SPLITTER = PunktSentenceTokenizer(KNOWN_ENDINGS)


# ---------- Asking for drafts ----------


def is_open(field):
    """Whether a field may ask for a draft. Short labels in small boxes, such as "Website", do not."""
    return field.kind == "textarea" or field.kind == "text" and len(words(field.label)) > 5


def draft_length(field):
    """The words that a draft should have."""
    most = WORDS_OF_DRAFT if field.kind == "textarea" else LINE_OF_TEXT
    return min(most, field.max_length // 9) if field.max_length else most


def wanted_length(field):
    """The length of a draft as the model is told."""
    most = draft_length(field)
    # The model tends to stay a little under what is asked for.
    return f"{most * 23 // 20} to {most * 27 // 20} words" if most > LINE_OF_TEXT else f"at most {most} words"


def draft_size(field):
    """The tokens that a draft may take."""
    return 60 + int(draft_length(field) * 2.6)


def job_text(posting, most):
    """The parts of the job page that matter most: its start, with the title and the place, then
    the tasks and requirements, then the rest."""
    lines = [line.strip() for line in posting.splitlines() if line.strip()]
    text = "\n".join(lines)
    if len(text) <= most or most <= MAX_PAGE_TOP:
        return text[:most]
    start, size = 0, 0
    while start < len(lines) and size < MAX_PAGE_TOP:
        size += len(lines[start]) + 1
        start += 1
    found = next((i for i, line in enumerate(lines[start:], start) if len(words(line)) <= 8 and
                  mentions(line, WORDS["job_parts"])), start)
    return "\n".join([*lines[:start], *lines[found:], *lines[start:found]])[:most]


def draft_answers(fields, profile, posting):
    """Draft answers to opinion questions in a call of their own."""
    try:
        return ask_drafts(fields, profile, posting)
    except LimitReached:
        if len(fields) == 1:
            return [Answer(id=fields[0].id, status="blank", reason=left_out(), may_draft=True)]
    # The ones that are not required are left out first.
    order = sorted(fields, key=lambda f: not f.required)
    half = (len(order) + 1) // 2
    found = {a.id: a for part in (order[:half], order[half:]) for a in draft_answers(part, profile, posting)}
    return [found[f.id] for f in fields]


def ask_drafts(fields, profile, posting):
    """Ask the model for these drafts in one call."""
    check_english(" ".join([*(f.label for f in fields), posting]), "form")
    lines = profile_lines(profile, [f.label for f in fields])
    questions = [json.dumps({"id": str(i), "question": f.label[:1000], "length": wanted_length(f)}, ensure_ascii=False)
                 for i, f in enumerate(fields, 1)]
    text = f"JOB PAGE\n{job_text(posting, MAX_POSTING)}\n\nQUESTIONS\n" + "\n".join(questions)
    with asking(drafts=len(fields)):
        reply = model.chat(DRAFT_PROMPT, text, Drafts, 40 + sum(map(draft_size, fields)), shared=shared(lines))
    drafts = {d.id.strip(): d.text for d in reply.drafts}
    return [check_draft(f, drafts[str(i)], reply.names, lines, posting) if str(i) in drafts else
            Answer(id=f.id, status="blank", reason="No draft was written yet", may_draft=True)
            for i, f in enumerate(fields, 1)]


# ---------- Reading what the model wrote ----------

# The model's own line numbers, such as [R3,F1], [R3-R6] or [-]. In tailored resumes, K lines and E entries too.
LINE = r"(?:[RFKE]?\d+(?:\s*[-–]\s*[RFKE]?\d+)?|[-–]|none)"
MARK = re.compile(rf"[ \t]*\[\s*({LINE}(?:\s*[,;]\s*{LINE})*)\s*\]([.!?…]?)", re.IGNORECASE)


def references_of(mark):
    """["R3", "R4", "R5"] for "R3-R5"."""
    found = []
    for part in mark.replace(";", ",").replace("–", "-").split(","):
        first, dash, last = (x.strip() for x in part.partition("-"))
        a, b = first.lstrip("RFKErfke"), last.lstrip("RFKErfke")
        if dash and a.isdecimal() and b.isdecimal() and 0 <= int(b) - int(a) < 50:
            found += [f"{first[:len(first) - len(a)] or 'R'}{n}" for n in range(int(a), int(b) + 1)]
        else:
            found.append(part.strip())
    return found


def sentences_of(draft):
    """[(text with the space after it, references or None)] of a draft."""
    found, start = [], 0
    marks = list(MARK.finditer(draft))
    for mark in [*marks, None]:
        text = draft[start:mark.start()] + mark[2] if mark else draft[start:]
        if mark and not text.strip() and found:  # two marks after one sentence
            found[-1] = (found[-1][0], [*(found[-1][1] or []), *references_of(mark[1])])
        elif text.strip():
            lead = text[:len(text) - len(text.lstrip())]
            if found and lead:  # the space belongs to the sentence before
                found[-1] = (found[-1][0] + lead, found[-1][1])
            # Sentences without a mark of their own share the next one.
            text = text.strip()
            starts = [a for a, _ in SPLITTER.span_tokenize(text)] + [len(text)]
            references = references_of(mark[1]) if mark else None
            found += [(text[a:b], references) for a, b in zip(starts, starts[1:])]
        start = mark.end() if mark else 0
    if found:
        found[-1] = (found[-1][0].rstrip(), found[-1][1])
    return found


def check_draft(field, draft, names, lines, posting):
    """The whole draft, with a warning for each sentence that may be made up."""
    found = sentences_of(draft or "")
    if not found:
        return Answer(id=field.id, status="blank", reason="Your profile has nothing to base a draft on; "
                      "an extra fact about this would help")
    text = "".join(part for part, _ in found)
    short = ""
    if field.max_length and len(text) > field.max_length:  # the page would cut it in the middle
        while len(found) > 1 and len("".join(part for part, _ in found).rstrip()) > field.max_length:
            found.pop()
        found[-1] = (found[-1][0].rstrip(), found[-1][1])
        text = "".join(part for part, _ in found)
        short = f"Shortened to the {field.max_length} characters that fit"
    if field.max_length and len(text) > field.max_length:
        return Answer(id=field.id, status="blank", reason=f"The draft was longer than {field.max_length} characters")
    warnings = draft_warnings(field, found, names, lines, posting)
    keys = [cited(lines, references or []) for _, references in found]
    return Answer(id=field.id, status="draft", values=[text], category="opinion",
                  sources=describe(lines, list(dict.fromkeys(k for part in keys for k in part))),
                  reason=". ".join(filter(None, [short, motive_hint(field, lines)])),
                  sentences=[Sentence(text=part, sources=describe(lines, mine), warning=warning)
                             for (part, _), mine, warning in zip(found, keys, warnings)])


def motive_hint(field, lines):
    """A tip for "Why us?" if the profile says nothing about what the applicant looks for."""
    if not mentions(field.label, WORDS["about_company"]) or any(
            key[0] == "F" and mentions(name, ["looking for", "want", "motivation", "goals", "interests"])
            for key, (name, _) in lines.items()):
        return ""
    return "More personal with your own reason: add a fact such as “What I am looking for in my next job”"


# ---------- Drafts that were reviewed before ----------


def reused_draft(field, profile, posting):
    """A draft that the user reviewed for the same question in an earlier application."""
    if not is_open(field):
        return None
    text = next((d.text for d in reversed(profile.drafts) if phrase(d.question) == phrase(field.label)), None)
    if not text or field.max_length and len(text) > field.max_length:
        return None
    return Answer(id=field.id, status="draft", values=[text], category="opinion", reused=True,
                  reason="Your own text from an earlier application. Check that it fits this one",
                  sentences=[Sentence(text=text)])


def is_general(question, text, profile, posting):
    """Whether a draft can be used for another application: it must not be about this company."""
    if mentions(question, WORDS["about_company"]) or mentions(question, WORDS["this_job"]):
        return False
    known = set(words(" ".join(value for _, value in profile_lines(profile, [question]).values())))
    page = set(words(posting[:MAX_PAGE_TOP]))
    return not any(word in page and not known_word(word, known) for name in names_in(text) for word in words(name))

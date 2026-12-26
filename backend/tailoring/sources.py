"""Everything a tailored resume may be based on, as entries with numbered lines: the resume, the
knowledge base and the public facts. The model can only point to these lines.

R lines are from the resume, K lines from the knowledge base, F lines are facts. What the knowledge
base says about a job of the resume joins that entry; the resume's own title and dates win.
"""
from dataclasses import dataclass, field

from backend.drafting.drafts import job_text
from backend.knowledge.join import Joined, same_entry
from backend.knowledge.read_file import Entry, Statement
from backend.language import similar
from backend.language.text import phrase, strings, words
from backend.profile.facts import relevant, within
from backend.settings import settings

MAX_POSTING = 6000  # characters of the job description
HEADS = ("title", "organization", "location", "start_date", "end_date", "link", "detail")


@dataclass
class PoolEntry:
    """A job, project, school and so on, with the numbers of its lines."""
    id: str
    kind: str  # experience, projects, education, certifications or other
    head: dict  # the parts of HEADS, which the model never writes
    section: str = ""  # the heading of a section of its own, such as Languages
    lines: list = field(default_factory=list)
    in_resume: bool = True
    known: Entry | None = None  # to compare it with the knowledge base


@dataclass
class Pool:
    """All entries, and all lines as {number: (where it is from, text)}."""
    entries: list = field(default_factory=list)
    lines: dict = field(default_factory=dict)

    def add(self, letter, source, text):
        """Give a line its number."""
        number = f"{letter}{sum(key[0] == letter for key in self.lines) + 1}"
        self.lines[number] = (source, text)
        return number

    def entry(self, number):
        """The entry with this number, or None."""
        return next((e for e in self.entries if e.id == number), None)

    def heads(self):
        """{entry: its title, employer and so on}, which prove a degree or a job title."""
        return {e.id: ("resume" if e.in_resume else "knowledge base", ", ".join(e.head[part] for part in HEADS if e.head.get(part)))
                for e in self.entries if any(e.head.values())}

    def show(self):
        """The pool as the model reads it."""
        text, taken = [], set()
        for entry in self.entries:
            head = ", ".join(entry.head[part] for part in HEADS if entry.head.get(part))
            text.append(f"# {entry.id} {entry.section or entry.kind}: {head}".rstrip(": "))
            text += [f"{key} {self.lines[key][1]}" for key in entry.lines]
            taken.update(entry.lines)
        rest = [f"{key} {source}: {value}" for key, (source, value) in self.lines.items() if key not in taken]
        return "\n".join([*text, "# Other lines", *rest])


# ---------- The resume ----------

def head_of(title="", organization="", location="", start_date="", end_date="", link="", detail=""):
    """The fixed parts of an entry, without null."""
    return dict(title=title or "", organization=organization or "", location=location or "",
                start_date=start_date or "", end_date=end_date or "", link=link or "", detail=detail or "")


def list_of(value):
    """A list from resume.json, which the user may have changed by hand."""
    return [v for v in value if v] if isinstance(value, list) else []


def add_resume(pool, resume):
    """Put the entries of resume.json into the pool."""
    def add(kind, head, statements, known=None, section=""):
        """One entry with its lines."""
        if known:
            known.facts = [Statement(text=text, source="resume") for text in statements]
        entry = PoolEntry(id=f"E{len(pool.entries) + 1}", kind=kind, head=head, section=section, known=known)
        entry.lines = [pool.add("R", section or head["organization"] or head["title"], text) for text in statements]
        pool.entries.append(entry)

    if resume.get("summary"):
        pool.add("R", "summary", resume["summary"])
    for e in list_of(resume.get("experience")):
        add("experience", head_of(e.get("title"), e.get("company"), e.get("location"), e.get("start_date"), e.get("end_date")),
            list_of(e.get("highlights")), known(e, "job", e.get("company"), e.get("title")))
    for e in list_of(resume.get("projects")):
        tools = list_of(e.get("technologies"))
        add("projects", head_of(e.get("name"), start_date=e.get("start_date"), end_date=e.get("end_date"), link=e.get("link")),
            [*list_of(e.get("highlights")), *([f"Made with: {', '.join(tools)}"] if tools else [])], known(e, "project", e.get("name")))
    for e in list_of(resume.get("education")):
        degree = ", ".join(filter(None, [e.get("degree"), e.get("field")]))
        detail = ". ".join(filter(None, [e.get("gpa") and f"GPA {e['gpa']}", ", ".join(list_of(e.get("honors")))]))
        courses = list_of(e.get("courses"))
        add("education", head_of(degree or e.get("institution"), degree and e.get("institution"), e.get("location"),
                                 e.get("start_date"), e.get("end_date"), detail=detail),
            [*list_of(e.get("details")), *([f"Courses: {', '.join(courses)}"] if courses else [])],
            known(e, "education", e.get("institution"), degree))
    for e in list_of(resume.get("certifications")):
        add("certifications", head_of(e.get("name"), e.get("issuer"), end_date=e.get("date")), [], known(e, "certificate", e.get("name")))
    for e in list_of(resume.get("other_sections")):
        add("other", head_of(), list_of(e.get("items")), section=e.get("title") or "Other")
    if skills := list_of(resume.get("skills")):
        pool.add("R", "skills", ", ".join(skills))


def known(entry, kind, name, role=""):
    """An entry of the resume in the form in which the knowledge base has it, to compare the two."""
    return Entry(kind=kind, name=name or "", role=role or "", start_date=entry.get("start_date") or "",
                 end_date=entry.get("end_date") or entry.get("date") or "")


# ---------- The knowledge base and the facts ----------

KINDS = {"job": "experience", "volunteering": "experience", "project": "projects", "publication": "projects",
         "education": "education", "certificate": "certifications", "course": "certifications"}
SECTIONS = {"award": "Awards", "other": "Additional Information"}  # headings of their own


def fitting(entries, questions):
    """The entries that fit the job best, as many as the settings allow."""
    def text(entry):
        """Everything that an entry says."""
        return " ".join([entry.name, entry.role, *entry.skills, *(fact.text for fact in entry.facts)])

    def size(entry):
        """About how many tokens an entry takes in a prompt."""
        return len(text(entry).encode()) / 3.8

    left = settings()["openai"]["max_reference_tokens"]
    if not left or sum(map(size, entries)) <= left:
        return entries
    rows = similar.closeness(questions, [text(e)[:400] for e in entries]) or [
        [len(set(words(q)) & set(words(text(e)))) for e in entries] for q in questions]
    best = [max((row[i] for row in rows), default=0) for i in range(len(entries))]
    return within(entries, sorted(range(len(entries)), key=lambda i: -best[i]), size, left)


def add_knowledge(pool, entries, other):
    """Put the knowledge base into the pool: into the entries of the resume that it is about, or as new ones."""
    for found in entries:
        entry = next((e for e in pool.entries if e.known and same_entry(e.known, found)), None)
        if not entry and found.kind == "job" and not (found.role and (found.start_date or found.end_date)):
            # A job without title or dates cannot stand in a resume, but what it says is still true.
            for fact in found.facts:
                pool.add("K", fact.source, f"{found.name}: {fact.text}")
            continue
        if not entry:
            kind = KINDS.get(found.kind, "other")
            title, organization = (found.role or found.name, found.name if found.role else found.where)
            entry = PoolEntry(id=f"E{len(pool.entries) + 1}", kind=kind, in_resume=False,
                              section=SECTIONS.get(found.kind, ""), head=head_of(
                title, organization, found.where if found.role else "", found.start_date, found.end_date, found.link))
            if found.kind == "volunteering" and "volunt" not in f"{title} {organization}".casefold():
                entry.head["title"] = f"{title} (volunteer)"  # it stands among the jobs, but was not a paid one
            pool.entries.append(entry)
        said = {phrase(pool.lines[key][1]) for key in entry.lines}
        entry.lines += [pool.add("K", fact.source, fact.text) for fact in found.facts if phrase(fact.text) not in said]
        if found.skills:
            entry.lines.append(pool.add("K", ", ".join(found.files), f"Made with or shows: {', '.join(found.skills)}"))
    for statement in other:
        pool.add("K", statement.source, statement.text)


def pool_of(profile, entries: list[Joined], other: list[Statement], posting):
    """Everything the resume for this job may be based on."""
    similar.load()
    pool = Pool()
    questions = [line for line in job_text(posting, MAX_POSTING).splitlines() if len(words(line)) > 2][:40]
    add_resume(pool, profile.resume)
    add_knowledge(pool, fitting([e for e in entries if not e.hidden], questions), other)
    for fact in relevant(profile.facts, questions):
        pool.add("F", fact.topic, fact.value)
    return pool


def describe_source(key, source, text):
    """A line as the user reads it, with where it is from."""
    short = text if len(text) <= 220 else f"{text[:220].rsplit(' ', 1)[0]}…"
    return f"{short} ({'your resume' if key[0] == 'R' or source == 'resume' else source})" if key[0] != "F" else f"{source}: {short} (your facts)"


def original_text(resume):
    """The words of the original resume, to show how well it fitted the job before."""
    return "\n".join(text for path, text in strings(resume) if not path.startswith("contact."))

"""The second and third step of a tailored resume: writing it, checking every statement, and having the
model improve what is wrong or missing while that raises the score.
"""
from dataclasses import dataclass, replace

from backend.ai import model
from backend.ai.costs import LimitReached
from backend.ai.prompts import REPAIR_PROMPT, WRITE_PROMPT
from backend.ai.replies import Repaired, Written
from backend.drafting.draft_warnings import numbers_in
from backend.drafting.drafts import references_of
from backend.language import similar
from backend.language.dates import is_now
from backend.language.text import phrase, words
from backend.profile.profile_lines import cited
from backend.tailoring.claims import claim_doubt, claim_problem, Known, without_long_forms
from backend.tailoring.score import found_in, reachable, score

ROUNDS = 2  # the most times that the model improves a version
ONE_LINE, TWO_LINES = 114, 225  # characters that fit; the browser measures exactly
SPILL = 150  # a second line with less than this wastes space
MOST_SKILLS = 40
SKILLS = "Skills"  # the group of those that the model puts into none
MORE_SKILLS = "Additional"
FEWEST_WORDS = 4  # of a point
REPEATS = 0.8  # two points that are this close say the same
ALIKE = 0.7  # the same, if they share a line
CLOSE = 0.5  # the same, if the later one is based on no other line
IMPACTS = ("result", "purpose", "scale", "none")  # what a statement says came of the work, the best first


@dataclass
class Point:
    """One statement of the resume."""
    entry: str
    lines: list
    text: str
    problem: str = ""  # why it cannot be used
    length: str = ""  # what is wrong with its length
    impact: str = ""  # one of IMPACTS, as the model says
    loose: bool = False  # whether no file says that it belongs to this entry


@dataclass
class Version:
    """One way to write the resume."""
    skills: list = None  # [(group, [skill])]
    points: list = None

    def good(self):
        """The points that can be used."""
        return [p for p in self.points if not p.problem]


class Writer:
    """Writes the resume for one job, step by step."""

    def __init__(self, shared, pool, plan, posting):
        """shared: the start of every prompt, which the model reads only once."""
        self.shared, self.pool, self.plan = shared, pool, plan
        taken = {key for e in pool.entries for key in e.lines}
        self.loose = {key for key in pool.lines if key[0] == "K" and key not in taken}  # they name no job or project
        self.measured = {}  # {(text, other): how close they are}
        texts = [f"{source} {text}" for source, text in pool.lines.values()]
        heads = [value for e in pool.entries for value in e.head.values() if value]
        follows = [t.text for t in plan.terms if t.state == "follows"]
        self.missing = [t.text for t in plan.terms if t.state == "missing"]
        self.known = Known([*texts, *heads, *follows], posting, self.missing)
        self.entries = {e.id: self.known_of(e) for e in pool.entries}

    def known_of(self, entry):
        """What the user said about one entry, so that a tool of one project is not claimed for another."""
        follows = self.terms_for(entry)
        facts = [f"{source} {text}" for key, (source, text) in self.pool.lines.items() if key[0] == "F"]
        return Known([*(self.pool.lines[key][1] for key in entry.lines), *entry.head.values(), *follows, *facts],
                     missing=self.missing)

    # ---------- Asking ----------

    def write(self):
        """The first version."""
        plan = "\n".join([f"The job's title: {self.plan.title}", "TERMS", *(
            f"{'must' if t.must else 'nice'}, {'skill' if t.skill else 'task'}, {t.state}"
            f"{' by ' + ', '.join(t.lines[:8]) if t.lines else ''}: {t.text}" for t in self.plan.terms),
            "ENTRIES AND POINTS", *(f"{number}: {count}, {'present tense for what the person still does, past tense for what is finished' if goes_on(self.pool.entry(number)) else 'past tense'}"
                                    for number, count in self.plan.points.items() if count)])
        reply = model.chat(WRITE_PROMPT, plan, Written, 2600, shared=self.shared)
        return Version(skills=self.read_skills(reply.skills), points=self.read_points(reply.points))

    def improve(self, version):
        """Have the model repair the version, as long as that makes it better."""
        for _ in range(ROUNDS):
            problems = self.problems(version)
            if not problems:
                break
            try:
                reply = model.chat(REPAIR_PROMPT, problems, Repaired, 1500, shared=self.shared)
            except LimitReached:
                break
            better = self.repaired(version, reply)
            if better is version:
                break
            version = better
        return version

    def quality(self, version):
        """What a version is worth: the score of what can be used, less a little for each flaw."""
        flaws = sum(bool(p.problem) for p in version.points) + len(self.unused_results(version)) + 0.5 * sum(bool(p.length) for p in version.good())
        return self.score(version) - 0.01 * flaws

    def score(self, version):
        """How much of what the user can show is in this version."""
        listed = [skill for _, skills in version.skills for skill in skills]
        heads = [", ".join(e.head.values()) for e in self.pool.entries if e.kind == "education" or e.id in self.plan.points]
        return score(self.plan.terms, [*heads, *(p.text for p in version.good())], listed)

    def problems(self, version):
        """The version with everything that is wrong or missing in it, for the model. "" if it is fine."""
        good = [*(", ".join(e.head.values()) for e in self.pool.entries), *(p.text for p in version.good())]
        unproven = [t for t in reachable(self.plan.terms) if not any(found_in(t.text, text) == 1 for text in good)]
        unproven = [t for t in unproven if t.must or not t.skill]  # a plus may be in the list of skills only
        unused = self.unused_results(version)
        if not unproven and not unused and not any(p.problem or p.length for p in version.points):
            return ""
        return "\n".join([
            "POINTS", *(f"P{i} {p.entry} [{','.join(p.lines)}] {p.text}" + (f"\n  problem: {p.problem or p.length}" if p.problem or p.length else "")
                        for i, p in enumerate(version.points, 1)),
            "TERMS THAT NO POINT PROVES YET", *(f"{t.text} (lines {', '.join(t.lines[:8])})" for t in unproven),
            "RESULTS THAT NO POINT USES YET", *(f"{entry} {key}: {self.pool.lines[key][1]}" for entry, key in unused)])

    def unused_results(self, version):
        """[(entry, line)] of the planned entries whose figures are in no point, as figures are the best proof."""
        found = []
        for number, count in self.plan.points.items():
            used = {n for p in version.good() if p.entry == number for n in figures(p.text)}
            lines = [key for key in self.pool.entry(number).lines if figures(self.pool.lines[key][1])]
            if count and lines and not used:
                found.append((number, lines[0]))
        return found

    # ---------- Reading what the model wrote ----------

    def read_points(self, found):
        """The points that name an entry, each with what is wrong with it."""
        points = []
        for item in found:
            number, references, impact, text = parts_of(item)
            if self.pool.entry(number) and words(text):
                points.append(self.point(number, references, text, impact))
        return self.without_repeats(points)

    def only_courses(self, point):
        """Whether a point of a school only repeats its courses, which stand below its name anyway."""
        return self.pool.entry(point.entry).kind == "education" and bool(point.lines) and all(
            self.pool.lines[key][1].startswith("Courses:") for key in point.lines)

    def without_repeats(self, points):
        """The points without those that say what an earlier one or the page itself says, such as a project that a job already names."""
        kept = []
        for point in points:
            if self.only_courses(point):
                continue
            earlier = [p for p in kept if not p.problem]
            near = self.near(point.text, [p.text for p in earlier]) if not point.problem else []
            used = {line for p in earlier if p.entry == point.entry for line in p.lines}
            limits = [REPEATS if p.entry != point.entry or not set(p.lines) & set(point.lines) else
                      CLOSE if set(point.lines) <= used else ALIKE for p in earlier]
            if not any(n >= limit for n, limit in zip(near, limits)):
                kept.append(point)
        return kept

    def near(self, text, others):
        """How close a text is to each of the others. What was measured before is not measured again."""
        new = [other for other in others if (text, other) not in self.measured]
        if new and (rows := similar.closeness([text], new)):
            self.measured |= {(text, other): n for other, n in zip(new, rows[0])}
        return [self.measured.get((text, other), 0) for other in others]

    def point(self, number, references, text, impact=""):
        """One point, checked."""
        entry, text = self.pool.entry(number), text.strip().rstrip(".")
        lines = cited(self.pool.lines, references_of(references.replace(" ", ",")))
        return Point(entry=number, lines=lines, text=text, problem=self.problem_of(entry, lines, text), length=length_of(text), impact=impact,
                     loose=any(key in self.loose for key in lines))

    def problem_of(self, entry, lines, text):
        """Why a point cannot be used, or ""."""
        given = [self.pool.lines[key][1] for key in lines]
        if not given:
            return "It names no line"
        if len(words(text)) < FEWEST_WORDS:
            return "It is not a statement"
        if any(key[0] != "F" and key not in entry.lines and key not in self.loose for key in lines):
            return "It uses lines of another entry"
        return claim_problem(text, [*given, *self.terms_for(entry)], self.entries[entry.id].plus(given))

    def terms_for(self, entry):
        """The terms of the job that this entry proves."""
        return [t.text for t in reachable(self.plan.terms) if set(t.lines) & {entry.id, *entry.lines}]

    def read_skills(self, groups):
        """The groups of skills that the user's lines show or that follow from them, with every such skill of the job."""
        named = [text for _, text in self.pool.lines.values()]
        follows = {phrase(t.text) for t in self.plan.terms if t.state == "follows"}
        tasks = [phrase(t.text) for t in self.plan.terms if not t.skill]  # "working code" is no skill
        seen, found = set(), []
        loose = ", ".join(item for item in groups if ":" not in item)  # skills without the name of a group
        for item in [*(item for item in groups if ":" in item), *([f"{SKILLS}: {loose}"] if loose else [])]:
            group, _, skills = item.partition(":")
            kept = []
            for skill in split_skills(skills):
                key = "".join(words(without_long_forms(skill, self.known))) or skill.casefold()
                if key in seen or phrase(skill) in [*tasks, *map(phrase, self.missing)] or len(seen) >= MOST_SKILLS:
                    continue
                if phrase(skill) in follows or any(shows(skill, text) for text in named):
                    seen.add(key)
                    kept.append(as_listed(skill))
            if kept and group.strip():
                found.append((group.strip(), kept))
        self.add_skills(found)
        self.add_own(found)
        return found

    def add_own(self, groups):
        """Put the rest of the skills that the resume lists itself into the last group. Searches look for them."""
        listed = next((text for key, (source, text) in self.pool.lines.items() if key[0] == "R" and source == "skills"), "")
        seen = {"".join(words(without_long_forms(skill, self.known))) for _, skills in groups for skill in skills}
        rest = [skill for skill in split_skills(listed) if "".join(words(skill)) not in seen]
        if rest := rest[:max(0, MOST_SKILLS - sum(len(skills) for _, skills in groups))]:
            groups.append((MORE_SKILLS, rest))

    def add_skills(self, groups):
        """Put the job's skills that the model forgot into the groups they fit best. Not those that only follow from
        something: if no group names them, they are too uncertain."""
        for term in self.plan.terms:
            if term.state != "shown" or not term.skill or any(found_in(term.text, skill) or found_in(skill, term.text) for _, skills in groups for skill in skills):
                continue
            if not groups:
                groups.append((SKILLS, []))
            rows = similar.closeness([term.text], [f"{group}: {', '.join(skills)}" for group, skills in groups])
            groups[rows[0].index(max(rows[0])) if rows else 0][1].insert(0, as_listed(term.text))

    def repaired(self, version, reply):
        """The version with those new and changed points that make it better."""
        for item in reply.points:
            number, references, impact, text = parts_of(item)
            if not words(text):
                continue
            points = list(version.points)
            if number[:1] == "P" and number[1:].isdecimal() and 0 < int(number[1:]) <= len(points):
                row = int(number[1:]) - 1
                old = points[row]
                named = references if cited(self.pool.lines, references_of(references.replace(" ", ","))) else ",".join(old.lines)
                points[row] = self.point(old.entry, named, text, impact)
            elif self.pool.entry(number):
                points.append(self.point(number, references, text, impact))
            changed = replace(version, points=points)
            if len(self.without_repeats(points)) == len(points) and self.quality(changed) > self.quality(version):
                version = changed
        return version

    def doubt(self, text):
        """What the user should look at in a statement that is used."""
        return claim_doubt(text, self.known)


def parts_of(item):
    """(entry or point, lines, impact, text) of a point as the model writes it. It sometimes leaves out the impact, or
    describes it instead of naming its kind."""
    number, references, rest = [*map(str.strip, item.split("|", 2)), "", ""][:3]
    impact, _, text = map(str.strip, rest.rpartition("|"))
    return number, references, impact if impact in IMPACTS else "", text


def figures(text):
    """The numbers in a text that can show a result or a scale, so no years."""
    return {n for n in numbers_in(text) if n.replace(".", "").isdecimal() and not (len(n) == 4 and n[:2] in ("19", "20"))}


def goes_on(entry):
    """Whether an entry is a job that the person still has."""
    end = entry.head["end_date"]
    return entry.kind == "experience" and bool(entry.head["start_date"]) and (not end or is_now(end))


def length_of(text):
    """What is wrong with the length of a point, or ""."""
    if len(text) > TWO_LINES:
        return f"Too long: cut about {words_in(len(text) - TWO_LINES)} words"
    if ONE_LINE < len(text) < SPILL:
        return f"It wastes most of its second line: cut about {words_in(len(text) - ONE_LINE)} words, also the least useful detail"
    return ""


def words_in(characters):
    """About how many words that are."""
    return characters // 8 + 1


def split_skills(text):
    """The skills between commas, but not inside brackets: "Cloud (AWS, Azure)" is one."""
    parts, depth = [""], 0
    for c in text:
        depth += (c == "(") - (c == ")")
        if c == "," and depth <= 0:
            parts.append("")
        else:
            parts[-1] += c
    return [part.strip() for part in parts if words(part) or part.strip()]


def as_listed(skill):
    """"machine learning" as "Machine learning". One word stays as it is, as it may be a name such as "pandas"."""
    return skill[0].upper() + skill[1:] if " " in skill and skill.islower() else skill


def shows(skill, text):
    """Whether a line names a skill. Signs count: "C" is not in "C++", nor "C#"."""
    if any(not c.isalnum() and not c.isspace() and c in "+#" for c in skill) or len(skill) <= 2:
        return skill.casefold() in [part.strip(".;:()").casefold() for part in text.replace(",", " ").replace("/", " ").split()]
    return bool(found_in(skill, text))

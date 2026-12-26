// Keeps the extra facts safe. Every change goes through changeFacts(), which reads the file
// again, changes only what is needed, and never overwrites a file it cannot understand.
// The latest good version is also kept in facts.backup.json. The panel and the portal both use this.
import { app, disk, profile, toText } from "./files.js";

const FACTS = "facts.json";
const BACKUP = "facts.backup.json";
const otherWindows = new BroadcastChannel("applyporter facts");

// Checks for the parts of a fact.
export const isText = (x) => typeof x === "string";
const isTexts = (x) => Array.isArray(x) && x.every(isText);
const OPTIONAL = {
  id: isText, source: (x) => x === "typed" || x === "learned", questions: isTexts, values: isTexts,
  updated: isText, previous: (x) => typeof x === "object" && !Array.isArray(x),
  private: (x) => typeof x === "boolean", kind: isText, labels: isTexts, field: isText,
  maybe_private: (x) => typeof x === "boolean", last_used: isText,
};

// Returns the facts, each with its own id. Anything it does not know is kept as it is.
export function parseFacts(text) {
  const facts = JSON.parse(text);
  const ids = new Set();
  if (!Array.isArray(facts)) throw new Error("facts.json must be a list");
  return facts.map((fact) => {
    const { topic } = fact || {};
    const value = ["number", "boolean"].includes(typeof fact?.value) ? String(fact.value) : fact?.value;
    if (!isText(topic) || !isText(value)) {
      throw new Error('facts.json must be a list of {"topic": "...", "value": "..."}');
    }
    const good = { ...fact, topic, value };
    for (const [name, valid] of Object.entries(OPTIONAL)) {
      if (name in good && good[name] !== null && !valid(good[name])) delete good[name];
    }
    if (!good.id || ids.has(good.id)) good.id = crypto.randomUUID();
    ids.add(good.id);
    return good;
  });
}

// ---------- Reading and writing ----------

// The text of facts.json, or of its backup, or null if there is none.
async function readFacts(name = FACTS) {
  if (disk.folder) return (await disk.read(name))?.text() ?? null;
  const { facts } = await app.session.get("facts");
  return name === FACTS && facts ? facts : null;
}

// Saves the text of facts.json or of its backup.
async function writeFacts(text, name = FACTS) {
  if (disk.folder) await disk.write(name, text);
  else if (name === FACTS) await app.session.set({ facts: text }); // as text, because Chrome changes the order inside objects
}

// The facts in the backup, or null if it cannot be used.
async function readBackup() {
  try { return parseFacts(await readFacts(BACKUP) ?? "null"); } catch { return null; }
}

// Sets a damaged file aside under another name and puts the last good version in its place.
async function rescueFacts() {
  const file = await disk.read(FACTS);
  const name = `facts.damaged-${new Date().toISOString().replace(/\D/g, "").slice(0, 17)}.json`;
  await disk.write(name, file);
  if ((await disk.read(name)).size !== file.size) throw new Error("facts.json is damaged and could not be copied. Nothing was changed.");
  const backup = await readBackup();
  await writeFacts(toText(backup || profile.facts));
  app.notice(`facts.json could not be read, so it was kept as ${name}. ` + (backup ? "Your facts were restored from the backup."
    : profile.facts.length ? "Your facts were restored from this window." : "There was no backup, so the list starts empty."));
}

// change: gets the current list and returns the new one. It can run more than once.
export async function changeFacts(change) {
  try {
    const changed = await navigator.locks.request("applyporter facts", () => disk.alone(async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const before = await readFacts();
        let facts;
        try {
          facts = before === null ? structuredClone(profile.facts) : parseFacts(before);
        } catch {
          await rescueFacts();
          continue;
        }
        const next = parseFacts(toText(change(facts) || facts));
        const text = toText(next);
        const same = JSON.stringify(next) === (before === null ? "[]" : JSON.stringify(JSON.parse(before)));
        if (!same) {
          if (await readFacts() !== before) continue; // changed by another program meanwhile
          await writeFacts(text);
          if (await readFacts() !== text) continue;
        }
        const good = same ? before : text;
        if (disk.folder && good !== null && await readFacts(BACKUP) !== good) await writeFacts(good, BACKUP);
        profile.facts = next;
        return !same;
      }
      throw new Error("facts.json could not be saved, because something else keeps changing it. Please try again.");
    }));
    if (changed) otherWindows.postMessage("changed");
  } catch (err) {
    if (err.name !== "NotAllowedError") throw err;
    app.accessLost();
    throw new Error("Chrome no longer has access to your folder. Click “Reconnect folder”.");
  }
  document.dispatchEvent(new Event("facts changed"));
}

let refreshing = false; // many changes in a row need only one refresh
otherWindows.onmessage = () => {
  if (refreshing) return;
  refreshing = true;
  changeFacts((facts) => { refreshing = false; return facts; })
    .catch((err) => { refreshing = false; app.say(err.message); });
};

// Whether two topics or questions are the same, apart from capitals.
export const sameText = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Adds these facts to the saved ones. Asks if both have a different answer for a topic.
export async function mergeFacts(mine) {
  let answer = null;
  await changeFacts((facts) => {
    const clashes = [];
    for (const fact of mine) {
      const old = facts.find((f) => f.id === fact.id) || facts.find((f) => sameText(f.topic, fact.topic));
      if (!old) facts.push(fact);
      else if (old.value !== fact.value) clashes.push([old, fact]);
      else old.questions = [...new Set([...(old.questions || []), ...(fact.questions || [])])];
    }
    if (clashes.length) {
      answer ??= confirm("There are already different answers for: " +
        `${clashes.map(([old]) => old.topic).join(", ")}. OK keeps the saved ones. Cancel replaces them.`);
      if (!answer) for (const [old, fact] of clashes) facts[facts.indexOf(old)] = { ...fact, id: old.id };
    }
    return facts;
  });
}

// Reads the facts of a folder that was just opened, and adds those entered before that.
export async function loadFacts() {
  const mine = profile.facts;
  profile.facts = [];
  try {
    if (await readFacts() === null) {
      const backup = await readBackup();
      if (backup?.length && confirm(`facts.json is missing from the folder. Restore ${backup.length} facts from the backup?`)) {
        profile.facts = backup;
      }
    }
    await mergeFacts(mine);
    await loadNumbers();
  } catch (err) {
    profile.facts = mine;
    throw err;
  }
}

// ---------- Numbers for comparing facts ----------
// The server turns questions into numbers to see which are similar. For a long list that takes
// long, so they are kept next to the facts, on this device only, and sent along.

const NUMBERS = "facts.numbers.json";
export let numbers = {}; // text -> its numbers

// Reads the numbers that were saved for the facts of this folder.
async function loadNumbers() {
  try { numbers = JSON.parse(await (await disk.read(NUMBERS)).text()) || {}; } catch { numbers = {}; } // they can be calculated again
}

// Adds new numbers, and drops those of texts that are gone.
export async function keepNumbers(fresh) {
  if (!Object.keys(fresh || {}).length) return;
  const texts = new Set(profile.facts.flatMap(({ topic, questions }) =>
    [topic, ...(questions || []), questions?.length ? `${topic} / ${questions[0]}` : topic]));
  numbers = Object.fromEntries(Object.entries({ ...numbers, ...fresh }).filter(([text]) => texts.has(text)));
  if (disk.folder) await disk.write(NUMBERS, JSON.stringify(numbers));
}

// ---------- Changes to single facts ----------

// Changes one fact as the user typed it, or adds it. For use in changeFacts().
export function editFact(facts, id, edit, whole) {
  const old = facts.find((f) => f.id === id);
  if (!old) return [...facts, { id, ...whole, source: "typed", updated: new Date().toISOString() }];
  const next = { ...old, ...edit, source: "typed", updated: new Date().toISOString(), values: [], labels: [], previous: null };
  // Under another topic it is another fact, so what was known about the old one is dropped. A
  // private fact stays private, and another one is checked again.
  if (next.topic !== old.topic) Object.assign(next, { questions: [], private: old.private || null, kind: undefined, field: null, maybe_private: false });
  return facts.map((f) => f === old ? next : f);
}

// Marks a fact as private or not. Self-identification stays private.
export async function setPrivate(id, on) {
  await changeFacts((facts) => facts.map((f) => f.id === id && !f.kind ? { ...f, private: on, maybe_private: on && !!f.maybe_private } : f));
}

// Facts are held back from the AI model until it is known that they are not private. The server
// finds out by the topic, without asking a model. It never makes a private fact public.
export async function classifyFacts() {
  // Also those that the user marked as private at once: they may be self-identification.
  const unchecked = (f) => typeof f.private !== "boolean" || (f.private && f.kind === undefined);
  const open = profile.facts.filter((f) => unchecked(f) && f.topic && f.value);
  if (!open.length) return;
  const { topics } = await app.server("/classify", { topics: Object.fromEntries(open.map((f) => [f.id, f.topic])) }, { quiet: true });
  await changeFacts((facts) => facts.map((f) => topics[f.id] && unchecked(f)
    && open.some((o) => o.id === f.id && o.topic === f.topic)
    ? { ...f, ...topics[f.id], private: f.private || topics[f.id].private } : f));
}

// Remembers when facts filled in a field, to find those that are not needed any more.
export async function noteUse(ids) {
  const today = new Date().toISOString().slice(0, 10);
  if (ids.size) await changeFacts((facts) => facts.map((f) => ids.has(f.id) ? { ...f, last_used: today } : f));
}

// The kept fact also answers the questions of the other one. If one was private, it is private.
export function mergePair(facts, id, gone) {
  const [kept, other] = [id, gone].map((x) => facts.find((f) => f.id === x));
  if (!kept || !other) return facts;
  const merged = { ...kept, private: kept.private !== false || other.private !== false,
    questions: [...new Set([...(other.questions || []), ...(kept.questions || [])])].slice(-10) };
  return facts.filter((f) => f !== other).map((f) => f === kept ? merged : f);
}

// ---------- Tidying up ----------

export const TIDY_FROM = 150; // facts, from which on tidying up is offered

// Finds facts that mean the same (pairs) or are not used any more. Changes nothing.
export async function findTidy() {
  const facts = profile.facts.map(({ value, values, previous, labels, ...rest }) => ({ ...rest, value: "" })); // answers are not needed
  const { similar, unused, numbers: fresh } = await app.server("/tidy", { facts, numbers }, { quiet: true });
  await keepNumbers(fresh);
  const find = (id) => profile.facts.find((f) => f.id === id);
  return { similar: similar.map((pair) => pair.map(find)).filter((pair) => pair.every(Boolean)),
    unused: unused.map(find).filter(Boolean) };
}

// Undoes a change of these facts, by putting them back as they were.
export const putBack = (before) =>
  changeFacts((facts) => [...facts.filter((f) => !before.some((b) => b.id === f.id)), ...before]);

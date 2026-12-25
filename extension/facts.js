// Keeps the extra facts safe. Every change goes through changeFacts(), which reads the file
// again, changes only what is needed, and never overwrites a file it cannot understand.
// The latest good version is also kept in facts.backup.json.

const FACTS = "facts.json";
const BACKUP = "facts.backup.json";
const otherPanels = new BroadcastChannel("applyporter facts");

const isText = (x) => typeof x === "string";
const isTexts = (x) => Array.isArray(x) && x.every(isText);
const OPTIONAL = {
  id: isText, source: (x) => x === "typed" || x === "learned", questions: isTexts, values: isTexts,
  updated: isText, previous: (x) => typeof x === "object" && !Array.isArray(x),
  private: (x) => typeof x === "boolean", kind: isText, labels: isTexts, field: isText,
  maybe_private: (x) => typeof x === "boolean", last_used: isText,
};

// Returns the facts, each with its own id. Anything it does not know is kept as it is.
function parseFacts(text) {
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

async function readFacts(name = FACTS) {
  if (folder) return (await readFile(name))?.text() ?? null;
  const { facts } = await chrome.storage.session.get("facts");
  return name === FACTS && facts ? facts : null;
}

async function writeFacts(text, name = FACTS) {
  if (folder) await writeFile(name, text);
  else if (name === FACTS) await chrome.storage.session.set({ facts: text }); // as text, because Chrome changes the order inside objects
}

async function readBackup() {
  try { return parseFacts(await readFacts(BACKUP) ?? "null"); } catch { return null; }
}

// Sets a damaged file aside under another name and puts the last good version in its place.
async function rescueFacts() {
  const file = await readFile(FACTS);
  const name = `facts.damaged-${new Date().toISOString().replace(/\D/g, "").slice(0, 17)}.json`;
  await writeFile(name, file);
  if ((await readFile(name)).size !== file.size) throw new Error("facts.json is damaged and could not be copied. Nothing was changed.");
  const backup = await readBackup();
  await writeFacts(toText(backup || profile.facts));
  notice(`facts.json could not be read, so it was kept as ${name}. ` + (backup ? "Your facts were restored from the backup."
    : profile.facts.length ? "Your facts were restored from this panel." : "There was no backup, so the list starts empty."));
}

// change: gets the current list and returns the new one. It can run more than once.
async function changeFacts(change) {
  try {
    const changed = await navigator.locks.request("applyporter facts", async () => {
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
        if (folder && good !== null && await readFacts(BACKUP) !== good) await writeFacts(good, BACKUP);
        profile.facts = next;
        return !same;
      }
      throw new Error("facts.json could not be saved, because something else keeps changing it. Please try again.");
    });
    if (changed) otherPanels.postMessage("changed");
  } catch (err) {
    if (err.name !== "NotAllowedError") throw err;
    $("reconnect").hidden = false;
    throw new Error("Chrome no longer has access to your folder. Click “Reconnect folder”.");
  }
  showFacts();
}

let refreshing = false; // many changes in a row need only one refresh
otherPanels.onmessage = () => {
  if (refreshing) return;
  refreshing = true;
  changeFacts((facts) => { refreshing = false; return facts; })
    .catch((err) => { refreshing = false; say(err.message); });
};

const sameText = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Adds these facts to the saved ones. Asks if both have a different answer for a topic.
async function mergeFacts(mine) {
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
async function loadFacts() {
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
let numbers = {}; // text -> its numbers

async function loadNumbers() {
  try { numbers = JSON.parse(await (await readFile(NUMBERS)).text()) || {}; } catch { numbers = {}; } // they can be calculated again
}

async function keepNumbers(fresh) {
  if (!Object.keys(fresh || {}).length) return;
  const texts = new Set(profile.facts.flatMap(({ topic, questions }) =>
    [topic, ...(questions || []), questions?.length ? `${topic} / ${questions[0]}` : topic]));
  numbers = Object.fromEntries(Object.entries({ ...numbers, ...fresh }).filter(([text]) => texts.has(text)));
  if (folder) await writeFile(NUMBERS, JSON.stringify(numbers));
}

// ---------- The list in the panel ----------

const TIDY_FROM = 150; // facts
const unsaved = new Map(); // id -> { topic, value } of rows that are not complete yet

function showFacts() {
  $("profile-state").textContent = profile.resume
    ? `· resume and ${profile.facts.length} extra facts` : "· add your resume";
  if ($("facts").contains(document.activeElement)) return; // the user is typing; done on leaving
  const rows = profile.facts.map((fact) => factRow(fact.id, fact));
  for (const [id, fact] of unsaved) if (!profile.facts.some((f) => f.id === id)) rows.push(factRow(id, fact));
  $("facts").replaceChildren(...rows);
  $("tidy").hidden = profile.facts.length < TIDY_FROM;
}
$("facts").addEventListener("focusout", () => setTimeout(showFacts));

function factRow(id, shown) {
  const row = $("fact").content.cloneNode(true).firstElementChild;
  row.dataset.fact = id;
  const inputs = { topic: row.querySelector(".topic"), value: row.querySelector(".value") };
  for (const [part, input] of Object.entries(inputs)) {
    input.value = shown[part];
    input.onchange = guard(async () => {
      const topic = inputs.topic.value.trim();
      const value = inputs.value.value.trim();
      if (unsaved.has(id)) unsaved.set(id, { ...unsaved.get(id), topic, value });
      if (!topic || !value) return; // a fact needs both; use × to remove it
      await changeFacts((facts) => editFact(facts, id, { [part]: input.value.trim() }, { topic, value, ...(unsaved.get(id)?.private ? { private: true } : {}) }));
      unsaved.delete(id);
      classifyFacts().catch(() => {}); // tried again before filling
    });
  }
  privateBox(row, id, shown);
  row.querySelector(".remove").onclick = guard(async () => {
    unsaved.delete(id);
    document.activeElement?.blur();
    await changeFacts((facts) => facts.filter((f) => f.id !== id));
  });
  return row;
}

const LOCKED = "Always private: it is about you as a person (such as gender or health), and is never sent to an AI model.";
const HELD = "Not sent to AI. It fills in only the same question. Untick to let AI use it in other forms.";
const OPEN = "AI may use this. Tick to keep it from being sent from now on. What earlier forms sent cannot be taken back.";

// Fills in the "Private" box of a fact. Self-identification (it has a kind) cannot be unticked.
function privateBox(place, id, fact) {
  const box = place.querySelector(".private input");
  const saved = profile.facts.find((f) => f.id === id);
  box.checked = saved ? fact.private !== false : !!fact.private;
  box.disabled = !!fact.kind;
  place.querySelector(".private").title = fact.kind ? LOCKED : box.checked ? HELD : OPEN;
  place.querySelector(".private .why").textContent = !saved ? "" : fact.kind ? "always, as it is about you as a person"
    : box.checked ? "untick to let AI use it" : "";
  box.onchange = guard(async () => {
    if (unsaved.has(id)) { unsaved.get(id).private = box.checked; return; } // saved with the rest of the row
    const now = profile.facts.find((f) => f.id === id);
    if (!box.checked && now?.maybe_private && !confirm(
      `“${now.topic}” looks like a question about you as a person, such as gender, age or health. Let AI use it anyway?`)) {
      box.checked = true;
      return;
    }
    await setPrivate(id, box.checked);
  });
}

async function setPrivate(id, on) {
  await changeFacts((facts) => facts.map((f) => f.id === id && !f.kind ? { ...f, private: on, maybe_private: on && !!f.maybe_private } : f));
  showPrivate(id);
}

// The same fact can be in the list of facts and among the learned answers.
function showPrivate(id) {
  const fact = profile.facts.find((f) => f.id === id);
  if (fact) for (const place of document.querySelectorAll(`[data-fact="${id}"]`)) privateBox(place, id, fact);
}

function editFact(facts, id, edit, whole) {
  const old = facts.find((f) => f.id === id);
  if (!old) return [...facts, { id, ...whole, source: "typed", updated: new Date().toISOString() }];
  const next = { ...old, ...edit, source: "typed", updated: new Date().toISOString(), values: [], labels: [], previous: null };
  // Under another topic it is another fact, so what was known about the old one is dropped. A
  // private fact stays private, and another one is checked again.
  if (next.topic !== old.topic) Object.assign(next, { questions: [], private: old.private || null, kind: undefined, field: null, maybe_private: false });
  return facts.map((f) => f === old ? next : f);
}

$("add-fact").onclick = () => {
  const id = crypto.randomUUID();
  unsaved.set(id, { topic: "", value: "" });
  $("facts").append(factRow(id, unsaved.get(id)));
  $("facts").lastElementChild.querySelector("input").focus();
};

// Facts are held back from the AI model until it is known that they are not private. The server
// finds out by the topic, without asking a model. It never makes a private fact public.
async function classifyFacts() {
  // Also those that the user marked as private at once: they may be self-identification.
  const unchecked = (f) => typeof f.private !== "boolean" || (f.private && f.kind === undefined);
  const open = profile.facts.filter((f) => unchecked(f) && f.topic && f.value);
  if (!open.length) return;
  const { topics } = await server("/classify", { topics: Object.fromEntries(open.map((f) => [f.id, f.topic])) }, true);
  await changeFacts((facts) => facts.map((f) => topics[f.id] && unchecked(f)
    && open.some((o) => o.id === f.id && o.topic === f.topic)
    ? { ...f, ...topics[f.id], private: f.private || topics[f.id].private } : f));
  for (const { id } of open) showPrivate(id);
}

// Remembers when facts filled in a field, to find those that are not needed any more.
async function noteUse(ids) {
  const today = new Date().toISOString().slice(0, 10);
  if (ids.size) await changeFacts((facts) => facts.map((f) => ids.has(f.id) ? { ...f, last_used: today } : f));
}

// ---------- Tidying up ----------

const different = new Set(); // pairs that the user wants to keep apart

$("tidy-start").onclick = guard(async () => {
  const facts = profile.facts.map(({ value, values, previous, labels, ...rest }) => ({ ...rest, value: "" })); // answers are not needed
  const { similar, unused, numbers: fresh } = await server("/tidy", { facts, numbers }, true);
  await keepNumbers(fresh);
  const items = [];
  const find = (id) => profile.facts.find((f) => f.id === id);
  const add = (text, actions) => {
    const item = element("li", "");
    item.append(element("div", text, "answer"));
    for (const [name, action] of Object.entries(actions)) {
      const button = element("button", name);
      button.onclick = guard(async () => { await action(item); });
      item.append(button);
    }
    items.push(item);
  };
  const undoable = (item, text, before) => {
    const undo = element("button", "Undo");
    undo.onclick = guard(async () => {
      await changeFacts((list) => [...list.filter((f) => !before.some((b) => b.id === f.id)), ...before]);
      item.remove();
    });
    item.replaceChildren(element("div", text, "answer"), undo);
  };
  for (const [a, b] of similar) {
    if (different.has(`${a} ${b}`)) continue;
    const [one, two] = [find(a), find(b)];
    if (!one || !two) continue;
    const keep = (id, gone) => async (item) => {
      const before = [find(id), find(gone)];
      if (before.some((f) => !f)) return item.remove(); // removed meanwhile
      await changeFacts((list) => mergePair(list, id, gone));
      undoable(item, `Kept: ${before[0].topic}: ${before[0].value}`, structuredClone(before));
    };
    const show = (f) => `${f.topic}: ${f.value}`;
    add(`Do these mean the same?\n1. ${show(one)}\n2. ${show(two)}`, {
      "Keep only 1": keep(a, b), "Keep only 2": keep(b, a),
      "Keep both": (item) => { different.add(`${a} ${b}`); item.remove(); } });
  }
  for (const fact of unused.map(find).filter(Boolean)) {
    add(`Not used for 6 months: ${fact.topic}: ${fact.value}`, {
      Remove: async (item) => {
        const before = [find(fact.id)].filter(Boolean);
        await changeFacts((list) => list.filter((f) => f.id !== fact.id));
        undoable(item, `Removed: ${fact.topic}`, structuredClone(before));
      },
      Keep: async (item) => { await noteUse(new Set([fact.id])); item.remove(); } });
  }
  $("tidy-list").replaceChildren(...(items.length ? items : [element("li", "Nothing to tidy up.")]));
});

// The kept fact also answers the questions of the other one. If one was private, it is private.
function mergePair(facts, id, gone) {
  const [kept, other] = [id, gone].map((x) => facts.find((f) => f.id === x));
  if (!kept || !other) return facts;
  const merged = { ...kept, private: kept.private !== false || other.private !== false,
    questions: [...new Set([...(other.questions || []), ...(kept.questions || [])])].slice(-10) };
  return facts.filter((f) => f !== other).map((f) => f === kept ? merged : f);
}

// ---------- Learning from what the user fills in ----------

let waiting = []; // answers that are not handled yet: they stay here if something fails
let learning = Promise.resolve(); // one group at a time

async function learnFrom(observations) {
  waiting.push(...observations);
  learning = learning.then(handleWaiting);
  await learning;
}

async function handleWaiting() {
  if (!waiting.length) return;
  const group = [...new Map(waiting.map((o) => [o.id, o])).values()]; // the latest of each field
  waiting = [];
  $("learn-problem").hidden = true;
  try {
    const { changes, numbers: fresh } = await server("/learn", { facts: profile.facts, observations: group, numbers }, true);
    await keepNumbers(fresh);
    while (changes.length) {
      const seen = group.find((o) => o.id === changes[0].observation);
      await applyChange(seen, changes[0]);
      changes.shift();
      group.splice(group.indexOf(seen), 1);
    }
  } catch (err) {
    waiting = [...group, ...waiting];
    $("learn-problem").querySelector("span").textContent = `Not saved yet: ${err.message}`;
    $("learn-problem").hidden = false;
    $("learned").hidden = false;
  }
}
$("learn-again").onclick = () => learnFrom([]);

async function applyChange(seen, change) {
  if (change.action === "skip") {
    if (["Already known", "Empty"].includes(change.reason)) return;
    return showLearned(seen, `Not saved: ${change.reason}.`, change.may_keep
      ? { "Save anyway": () => learnFrom([{ ...seen, keep: true }]) } : {});
  }
  if (change.action === "ask") {
    return showLearned(seen, `${change.reason}.`, {
      "Use my new answer": () => saveChange(seen, change), "Keep the fact": () => {} });
  }
  if (change.action === "similar") {
    return showLearned(seen, change.reason, {
      "Update it": () => saveChange(seen, { ...change, fact: change.other }),
      "Save separately": () => saveChange(seen, { ...change, expected: null }), "Don't save": () => {} });
  }
  if (change.action === "unsure") {
    const item = showLearned(seen, change.reason, {
      Save: () => saveChange(seen, { ...change, fact: { ...change.fact, private: box.checked } }), "Don't save": () => {} });
    const box = addPrivateBox(item);
    box.checked = true;
    item.querySelector(".private .why").textContent = "untick to let AI use it";
    return;
  }
  await saveChange(seen, change);
}

function addPrivateBox(item) {
  const label = $("private").content.cloneNode(true).firstElementChild;
  item.querySelector(".answer").after(label);
  return label.querySelector("input");
}

async function saveChange(seen, { fact, expected }) {
  let before, outdated;
  await changeFacts((facts) => {
    before = facts.find((f) => f.id === fact.id);
    outdated = before ? before.value !== expected
      : expected !== null || facts.some((f) => sameText(f.topic, fact.topic));
    if (outdated) return facts;
    // The user may have ticked "Private" since the proposal was made.
    return before ? facts.map((f) => f === before ? { ...f, ...fact, private: f.private || fact.private } : f) : [...facts, fact];
  });
  if (outdated) { // the facts changed since the proposal was made, so make a new one
    seen.tries = (seen.tries || 0) + 1;
    if (seen.tries < 3) { waiting.push(seen); learning = learning.then(handleWaiting); }
    return;
  }
  usedFacts.set(seen.id, fact.id);
  if (before?.value === fact.value) return; // only learned another wording of the question
  const item = showLearned(seen, `${before ? "Updated" : "Saved"}: ${fact.topic}: ${fact.value}`, {
    Undo: () => changeFacts((facts) => {
      const now = facts.find((f) => f.id === fact.id);
      if (now?.value !== fact.value) return facts; // changed again since then
      const { private: earlier } = before || {};
      return before ? facts.map((f) => f !== now ? f
        : { ...before, private: now.private === fact.private ? earlier : now.private }) : facts.filter((f) => f !== now);
    }).then(() => showPrivate(fact.id)),
  });
  item.dataset.fact = fact.id;
  addPrivateBox(item);
  showPrivate(fact.id);
}

// One entry for each field, with buttons that remove the entry again.
function showLearned(seen, text, actions) {
  document.querySelector(`#learned li[data-field="${seen.id}"]`)?.remove();
  const item = element("li", "");
  item.dataset.field = seen.id;
  item.append(element("div", seen.label, "question"), element("div", text, "answer"));
  for (const [name, action] of Object.entries(actions)) {
    const button = element("button", name);
    button.onclick = guard(async () => {
      await action();
      item.remove();
      $("learned").hidden = !$("learned").querySelector("li") && $("learn-problem").hidden;
    });
    item.append(button);
  }
  $("learned").querySelector("ul").prepend(item);
  $("learned").hidden = false;
  return item;
}

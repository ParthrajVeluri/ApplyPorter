// The list of facts in the Profile tab, the "Private" boxes, and tidying up a long list.
import { $, buttons, element, guard } from "./dom.js";
import { changeFacts, classifyFacts, editFact, keepNumbers, mergePair, noteUse, numbers, setPrivate } from "./facts.js";
import { server } from "./server.js";
import { profile } from "./storage.js";

const TIDY_FROM = 150; // facts, from which on tidying up is offered
const unsaved = new Map(); // id -> { topic, value } of rows that are not complete yet

// Shows the facts as they are now, except in the row where the user is typing.
export function showFacts() {
  const count = profile.facts.length;
  $("profile-state").textContent = count === 1 ? "1 fact" : `${count || "No"} facts`;
  $("facts-count").textContent = count ? `${count} saved` : "Add some";
  if ($("facts").contains(document.activeElement)) return; // the user is typing; done on leaving
  const rows = profile.facts.map((fact) => factRow(fact.id, fact));
  for (const [id, fact] of unsaved) if (!profile.facts.some((f) => f.id === id)) rows.push(factRow(id, fact));
  $("facts").replaceChildren(...rows);
  $("tidy").hidden = profile.facts.length < TIDY_FROM;
}

// The row of one fact, which saves what the user changes in it.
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

// The same fact can be in the list of facts and among the learned answers.
export function showPrivate(id) {
  const fact = profile.facts.find((f) => f.id === id);
  if (fact) for (const place of document.querySelectorAll(`[data-fact="${id}"]`)) privateBox(place, id, fact);
}

// Adds an empty row. It becomes a fact when both parts are filled in.
export function addFact() {
  const id = crypto.randomUUID();
  unsaved.set(id, { topic: "", value: "" });
  $("facts").append(factRow(id, unsaved.get(id)));
  $("facts").lastElementChild.querySelector("input").focus();
}

// Adds a "Private" box to an entry that is not in the list. Returns the box.
export function addPrivateBox(item) {
  const label = $("private").content.cloneNode(true).firstElementChild;
  item.querySelector(".answer").after(label);
  return label.querySelector("input");
}

// Shows every change of the facts, also those from another panel. Rows are not rebuilt while the user
// types in one, but the boxes always follow.
export function followFacts() {
  document.addEventListener("facts changed", () => {
    showFacts();
    for (const id of new Set([...document.querySelectorAll("[data-fact]")].map((row) => row.dataset.fact))) showPrivate(id);
  });
  $("facts").addEventListener("focusout", () => setTimeout(showFacts));
}

// ---------- Tidying up ----------

const different = new Set(); // pairs that the user wants to keep apart

// Lists facts that mean the same or are not used any more. Nothing changes without a click.
export async function tidyUp() {
  const facts = profile.facts.map(({ value, values, previous, labels, ...rest }) => ({ ...rest, value: "" })); // answers are not needed
  const { similar, unused, numbers: fresh } = await server("/tidy", { facts, numbers }, { quiet: true });
  await keepNumbers(fresh);
  const items = [];
  const find = (id) => profile.facts.find((f) => f.id === id);
  const add = (text, actions) => {
    const item = element("li", "");
    item.append(element("div", text, "answer"));
    item.append(buttons(Object.fromEntries(Object.entries(actions).map(([name, action]) => [name, () => action(item)]))));
    items.push(item);
  };
  const undoable = (item, text, before) => {
    item.replaceChildren(element("div", text, "answer"), buttons({ Undo: async () => {
      await changeFacts((list) => [...list.filter((f) => !before.some((b) => b.id === f.id)), ...before]);
      item.remove();
    } }));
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
}

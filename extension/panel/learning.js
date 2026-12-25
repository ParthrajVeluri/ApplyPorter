// Learns facts from what the user fills in after a click on "Fill this form". The server proposes
// what to do with each answer, without asking an AI model. What is unclear is asked here.
import { $, buttons, element } from "./dom.js";
import { addPrivateBox, showPrivate } from "./fact-list.js";
import { changeFacts, keepNumbers, numbers, sameText } from "./facts.js";
import { server } from "./server.js";
import { profile } from "./storage.js";

// What filling in the form found out, which says more about a question than its text alone.
export const usedFacts = new Map(); // field id -> id of the fact that was filled in
export const sorted = new Map(); // field id -> { category, country } of the question

let waiting = []; // answers that are not handled yet: they stay here if something fails
let learning = Promise.resolve(); // one group at a time

// Learns from answers that the user entered. Those that could not be saved before are tried again.
export async function learnFrom(observations) {
  waiting.push(...observations);
  learning = learning.then(handleWaiting);
  await learning;
}

// Asks the server what the answers mean for the facts, and carries it out.
async function handleWaiting() {
  if (!waiting.length) return;
  const group = [...new Map(waiting.map((o) => [o.id, o])).values()]; // the latest of each field
  waiting = [];
  $("learn-problem").hidden = true;
  try {
    const { changes, numbers: fresh } = await server("/learn", { facts: profile.facts, observations: group, numbers }, { quiet: true });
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

// Carries out one proposal of the server, or asks the user first.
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

// Saves a proposed change, and shows it with Undo and a Private box.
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
    }),
  });
  item.dataset.fact = fact.id;
  addPrivateBox(item);
  showPrivate(fact.id);
}

// One entry for each field, with buttons that remove the entry again.
export function showLearned(seen, text, actions) {
  document.querySelector(`#learned li[data-field="${seen.id}"]`)?.remove();
  const item = element("li", "");
  item.dataset.field = seen.id;
  item.append(element("div", seen.label, "question"), element("div", text, "answer"));
  const closing = Object.entries(actions).map(([name, action]) => [name, async () => {
    await action();
    item.remove();
    $("learned").hidden = !$("learned").querySelector("li") && $("learn-problem").hidden;
  }]);
  if (closing.length) item.append(buttons(Object.fromEntries(closing)));
  $("learned").querySelector("ul").prepend(item);
  $("learned").hidden = false;
  return item;
}

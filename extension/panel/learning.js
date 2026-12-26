// Learns facts from what the user fills in after a click on "Fill this form". The server proposes
// what to do with each answer, without asking an AI model. What is unclear is asked here.
import { changeFacts, keepNumbers, numbers, sameText } from "./facts.js";
import { server } from "./server.js";
import { show, state } from "./state.js";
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
  show({ learnProblem: "" });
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
    show({ learnProblem: `Not saved yet: ${err.message}` });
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
    return showLearned(seen, change.reason, {
      Save: (box) => saveChange(seen, { ...change, fact: { ...change.fact, private: box } }), "Don't save": () => {} },
      { box: true, why: "untick to let AI use it" });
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
  showLearned(seen, `${before ? "Updated" : "Saved"}: ${fact.topic}: ${fact.value}`, {
    Undo: () => changeFacts((facts) => {
      const now = facts.find((f) => f.id === fact.id);
      if (now?.value !== fact.value) return facts; // changed again since then
      const { private: earlier } = before || {};
      return before ? facts.map((f) => f !== now ? f
        : { ...before, private: now.private === fact.private ? earlier : now.private }) : facts.filter((f) => f !== now);
    }),
  }, { fact: fact.id });
}

let lastKey = 0;

// One entry for each field, with buttons that remove the entry again. more: { fact (id) } shows the
// "Private" box of a saved fact, { box, why } one that is not saved yet and is given to the actions.
export function showLearned(seen, text, actions, more = {}) {
  const entry = { key: ++lastKey, seen, text, actions, ...more };
  show({ learned: [entry, ...state.learned.filter((e) => e.seen.id !== seen.id)] });
}

// Ticks the box of an entry that is not saved yet.
export const tickLearned = ({ key }, box) => show({ learned: state.learned.map((e) => e.key === key ? { ...e, box } : e) });

// Does what the user chose for an entry, and removes it.
/** @param {any} entry @param {string} name */
export async function chooseLearned(entry, name) {
  const { key, actions, box } = entry;
  await actions[name](box);
  show({ learned: state.learned.filter((e) => e.key !== key) });
}

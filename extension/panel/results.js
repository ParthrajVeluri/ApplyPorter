// The four lists that show what happened to each field: draft, blank, filled and kept.
import { show, state } from "./state.js";

// Adds a field to a list, or shows it again in its place.
//   answer   what was filled in
//   notes    why it was left blank, or where the answer comes from
//   actions  { "text on the button": what it does }
//   draft    the text with its sentences, see drafts.js
export function report(list, field, answer, notes = [], actions = {}, draft = null) {
  const item = { field, answer, notes, actions, draft };
  const old = state.results[list];
  const known = old.some((x) => x.field.id === field.id);
  change(list, known ? old.map((x) => x.field.id === field.id ? item : x) : [...old, item]);
}

const change = (list, items) => show({ results: { ...state.results, [list]: items } });

// Takes a field off a list, for example because the user filled it in.
export function dropItem(list, id) {
  if (state.results) change(list, state.results[list].filter((x) => x.field.id !== id));
}

// Notes that the fields left blank until now stay on the list, also if they go away.
export const keepBlanks = () => change("blank", state.results.blank.map((x) => ({ ...x, stays: true })));

// Starts the lists for a page.
export const startResults = () => show({ results: { draft: [], blank: [], filled: [], kept: [] } });

// The four lists that show what happened to each field: draft, blank, filled and kept.
import { $, buttons, element, guard, icon } from "./dom.js";
import { page } from "./page.js";

const LISTS = ["draft", "blank", "filled", "kept"];
const itemsOf = (list) => $(list).querySelectorAll("li[data-field]");

const titleOf = ({ label, required, section, row }) =>
  (section && row >= 0 ? `${section} ${row + 1}: ` : "") + label + (required ? " *" : "");

// The question of a field. A click on it goes to the field on the page.
function heading(field) {
  const title = element("span", titleOf(field), "question");
  if (!field.inPage) return title;
  const button = element("button", "", "go");
  button.title = "Go to field";
  button.append(title, icon("next"));
  button.onclick = guard(() => page(field.frameId, "show", field.inPage));
  return button;
}

// Adds a field to a list. Returns its entry.
//   answer   what was filled in
//   notes    why it was left blank, or where the answer comes from
//   actions  { "text on the button": what it does }
export function show(list, field, answer, notes = [], actions = {}) {
  const item = element("li");
  item.dataset.field = field.id;
  item.append(heading(field));
  if (answer) item.append(element("div", answer, "answer"));
  for (const note of notes) item.append(element("div", note, "note"));
  if (Object.keys(actions).length) item.append(buttons(actions));
  $(list).querySelector("ul").append(item);
  $(list).hidden = false;
  countResults();
  return item;
}

// Takes a field off a list, for example because the user filled it in.
export function dropItem(list, id) {
  document.querySelector(`#${list} li[data-field="${id}"]`)?.remove();
  $(list).hidden = !itemsOf(list).length;
  countResults();
}

// Empties all lists before a page is filled in.
export function clearResults() {
  for (const list of LISTS) {
    $(list).hidden = true;
    $(list).querySelector("ul").replaceChildren();
  }
  $("results").hidden = true;
  countResults();
}

// Updates the numbers above the lists.
export function countResults() {
  for (const list of ["filled", "draft", "blank"]) $(`count-${list}`).textContent = itemsOf(list).length;
  $("word-draft").textContent = itemsOf("draft").length === 1 ? "draft" : "drafts";
  $("filled").querySelector("summary").textContent = `Filled in (${itemsOf("filled").length})`;
  $("kept").querySelector("summary").textContent = `Already filled in, not changed (${itemsOf("kept").length})`;
}

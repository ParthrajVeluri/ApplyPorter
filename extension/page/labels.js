// Small helpers for all scripts on the job page, and finding the text that belongs to a field.
// The scripts in this folder are loaded together (panel/page.js has the list) and share their
// functions. The page's own scripts cannot see them. docs/extension.md explains how they work.

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const clean = (text) => (text || "").replace(/\s+/g, " ").trim();
const label = (text) => clean(text).replace(/[\s*✱]+$/, "");
const textsOf = (elements) => [...elements].map((el) => clean(el.textContent));
const choices = (options) => [...options].filter((o) => o.value && !o.disabled); // without "Select one"

// Calls check() until it returns something, for at most ms milliseconds. Returns its last result.
async function until(check, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    const result = check();
    if (result) return result;
  }
  return check();
}

// Whether the user can see an element.
function visible(el) {
  if (!el || !el.getClientRects().length) return false;
  const box = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && style.opacity !== "0";
}

// ---------- Labels ----------

// The text of a block without the controls inside it, such as a dropdown's options.
function textOnly(el) {
  const copy = el.cloneNode(true);
  const copies = [...copy.querySelectorAll("*")]; // same order as the originals
  [...el.querySelectorAll("*")].forEach((original, i) => {
    if (getComputedStyle(original).display === "none") copies[i].remove();
  });
  copy.querySelectorAll("script, style, svg, button, select, textarea, [role=listbox], [aria-live]")
    .forEach((x) => x.remove());
  return clean(copy.textContent);
}

// The elements with these ids, which are separated by spaces.
const elementsOf = (ids) => (ids || "").split(/\s+/).map((id) => id && document.getElementById(id)).filter(Boolean);
const byIds = (ids, own) => clean(elementsOf(ids).filter((el) => el.id !== own).map((el) => el.textContent).join(" "));

const ownLabel = (el) => clean([...(el.labels || [])].map(textOnly).join(" ")) ||
  byIds(el.getAttribute("aria-labelledby"), el.id) || clean(el.getAttribute("aria-label"));

const MENU_BUTTON = "button[aria-haspopup=listbox]"; // a dropdown that is a button
const CONTROLS = "input:not([type=hidden]), select, textarea, [role=combobox], [role=radio], " +
  `[role=checkbox], button[aria-pressed], ${MENU_BUTTON}`;

// The text next to a control: the smallest surrounding block that has text besides the
// options and holds no other question.
function nearbyText(members, optionTexts) {
  const own = new Set(members);
  for (let box = members[0].parentElement; box && box !== document.body; box = box.parentElement) {
    if (!members.every((m) => box.contains(m))) continue;
    const others = [...box.querySelectorAll(CONTROLS)].filter((c) =>
      !own.has(c) && !members.some((m) => m.contains(c) || c.contains(m)) && visible(c));
    if (others.length) return "";
    let text = textOnly(box);
    for (const option of [...optionTexts].sort((a, b) => b.length - a.length)) {
      const at = text.lastIndexOf(option);
      if (option && at >= 0) text = text.slice(0, at) + text.slice(at + option.length);
    }
    if (/[\p{L}\p{N}]/u.test(text)) return clean(text).slice(0, 600);
  }
  return "";
}

const BOX = "fieldset, [role=radiogroup], [role=group]";
const legendOf = (box) => [...box.querySelectorAll("legend")].find((l) => l.closest(BOX) === box); // not of a box inside it
const nameOfBox = (box) => clean(legendOf(box)?.textContent) ||
  byIds((box.getAttribute("aria-labelledby") || "").replace(/hiddenDateValueId\S*/g, "")) || clean(box.getAttribute("aria-label"));
// The name of the box that holds all these controls, such as a fieldset, or "".
function boxLabel(members) {
  const box = members[0].closest(BOX);
  return box && members.every((m) => box.contains(m)) ? nameOfBox(box) : "";
}
const groupLabel = (members, optionTexts) => boxLabel(members) || nearbyText(members, optionTexts);

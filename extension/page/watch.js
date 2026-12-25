// Marks drafts until the user reviewed them, and notices what the user fills in.

// ---------- Drafts waiting for review ----------

const drafts = new Map(); // id -> the outline the element had before
const drafted = new Set(); // ids of fields that held a draft at any time
const COLORS = { draft: "#2450F5", warned: "#D9480F" };
const edits = new Set(); // elements whose edits are reported already

// Takes the mark off a draft and tells the panel.
function reviewed(id) {
  const { el } = fields.get(id);
  if (!drafts.has(id)) return;
  el.style.outline = drafts.get(id);
  drafts.delete(id);
  chrome.runtime.sendMessage({ reviewed: id, text: el.value }).catch(() => {}); // the panel may be closed
}

// state: "draft", or "warned" if a sentence may be made up
function markDraft(id, state) {
  const { el } = fields.get(id);
  if (!drafts.has(id)) drafts.set(id, el.style.outline);
  drafted.add(id);
  el.style.outline = `3px solid ${COLORS[state]}`;
  if (edits.has(el)) return;
  edits.add(el);
  let timer = null;
  const report = () => {
    clearTimeout(timer);
    timer = null;
    chrome.runtime.sendMessage({ edited: id, text: el.value }).catch(() => {});
  };
  el.addEventListener("input", (event) => {
    if (!event.isTrusted) return; // the page or this script, not the user
    clearTimeout(timer);
    timer = setTimeout(report, 600);
  });
  el.addEventListener("blur", () => { if (timer) report(); });
}

// ---------- Noticing what the user fills in ----------
// Starts only after the user clicked "Fill this form". A field counts only if the user
// typed or clicked in it; what the page or this script changes is ignored.

const PAUSE = 2500; // ms after the last key or click before an answer counts as finished
const touched = new Map(); // id -> { before: its values until then, at: time of the last action }
const skipped = new WeakSet(); // controls that are not fields
let watching = false;
let lastCombo = null;

// The answers in a field at this moment, as a list.
function valuesOf({ el, members, combo, options, date }) {
  if (date) return [dates.read(date)].filter(Boolean);
  if (members) return [...options].filter(([, box]) => isOn(box)).map(([text]) => text);
  if (el.tagName === "SELECT") {
    return [...el.selectedOptions].filter((o) => o.value && !o.disabled).map((o) => clean(o.textContent));
  }
  if (combo && !el.matches(MENU_BUTTON) && chipsOf(el).length) return chipsOf(el);
  const text = combo ? comboValue(el) : el.value.trim();
  return text ? [text] : [];
}

// The id of the field that an element belongs to, or null.
function fieldOf(target) {
  for (const [id, { el, members, date }] of fields) {
    if (date && target.closest("[data-automation-id=dateInputWrapper]")?.contains(el)) return id; // its text or calendar
    if ((members || date?.members || [el]).some((c) => c.contains(target) ||
        [...(c.labels || [])].some((l) => l.contains(target)))) return id;
  }
  for (const [id, { el, combo }] of fields) if (combo && comboBox(el).contains(target)) return id;
  return target.closest("[role=listbox], [role=option]") ? lastCombo : null;
}

// Notes that the user typed or clicked in a field, and what was in it before.
function noteAction(event) {
  const target = event.composedPath()[0];
  if (!event.isTrusted || !(target instanceof Element)) return;
  let id = fieldOf(target);
  const control = target.closest(CONTROLS) || target.closest("label")?.control;
  if (!id && control && !skipped.has(control)) {
    scan(false); // the field may have appeared after the form was filled in
    id = fieldOf(target);
    if (!id) skipped.add(control);
  }
  if (!id) return;
  const field = fields.get(id);
  lastCombo = field.combo ? id : lastCombo;
  if (field.kind === "file" || /^(cc-|one-time-code|.*password)/.test(field.el.getAttribute("autocomplete") || "")) return;
  if (!touched.has(id)) touched.set(id, { before: valuesOf(field) });
  touched.get(id).at = Date.now();
}

// Whether the user seems to be done with a field.
function finished(id) {
  const { el, members, date } = fields.get(id);
  if (busy || Date.now() - touched.get(id).at < PAUSE) return false;
  if (members || el.tagName === "SELECT" || el.matches(MENU_BUTTON)) return true;
  if (date) return !date.members.includes(document.activeElement) || !document.hasFocus();
  // Text that is still being typed is not an answer yet.
  return document.activeElement !== el || !document.hasFocus() || (fields.get(id).combo && !el.value);
}

// Tells the panel what the user filled in. all: also what is not finished, as the page is closing.
function report(all) {
  const observed = [];
  const inBlock = (el) => blocks.some((b) => b.box.contains(el)) || [...sections.values()].some((s) => inSection(s, el));
  for (const [id, { before }] of touched) {
    if (!all && !finished(id)) continue;
    const field = fields.get(id);
    const values = valuesOf(field);
    const same = values.join("\n") === before.join("\n");
    // An open dropdown may still get its answer, so keep waiting while the user is in it.
    if (same && !all && document.activeElement === field.el) continue;
    touched.delete(id);
    if (same || !values.length || inBlock(field.el)) continue; // one job or school is not a fact for every form
    observed.push({
      id, label: label(field.label), kind: field.kind, options: [...(field.options?.keys() || [])],
      values, field: ownDetail(field.el), drafted: drafted.has(id),
    });
  }
  if (observed.length) chrome.runtime.sendMessage({ observed, final: !!all }).catch(() => {}); // panel closed
}

const reportAll = (event) => { if (event.isTrusted && !busy) report(true); };
// The browser sends a trusted change event only when the user picks from a plain dropdown.
const noteSelect = (event) => { if (event.target.tagName === "SELECT") noteAction(event); };
const ACTIONS = ["keydown", "pointerdown", "paste", "drop"];
let timer = null;

// Starts or stops noticing what the user fills in.
function watch(on) {
  if (on === watching) return;
  watching = on;
  const change = on ? "addEventListener" : "removeEventListener";
  for (const type of ACTIONS) window[change](type, noteAction, true);
  window[change]("change", noteSelect, true);
  window[change]("submit", reportAll, true);
  window[change]("pagehide", reportAll, true);
  touched.clear();
  clearInterval(timer);
  if (on) timer = setInterval(() => report(false), 500);
}

// Enters answers the way a person would, and checks that the page accepted them.

const fire = (el, type, Kind = Event, more = {}) =>
  el.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, composed: true, ...more }));

const fireKey = (el, type, key, code, keyCode) => fire(el, type, KeyboardEvent, { key, code, keyCode, which: keyCode });
// Presses a key that has a name, such as Backspace.
const pressKey = (el, name, keyCode, types = ["keydown", "keyup"]) => types.forEach((type) => fireKey(el, type, name, name, keyCode));

// While the panel has the keyboard focus the browser holds back the page's focus events,
// and scripted dropdowns wait for them. Send them if they did not arrive.
function focus(el, on) {
  let arrived = false;
  const note = () => { arrived = true; };
  const type = on ? "focusin" : "focusout";
  el.addEventListener(type, note, { once: true });
  if (on) el.focus({ preventScroll: true }); else el.blur();
  el.removeEventListener(type, note);
  if (!arrived) {
    fire(el, on ? "focus" : "blur", FocusEvent, { bubbles: false });
    fire(el, type, FocusEvent);
  }
}

// Puts a value in a control and tells the page about it.
function setValue(el, value) {
  // The browser's own setter, because React replaces the one on the element.
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement
    : el.tagName === "SELECT" ? HTMLSelectElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, value);
  fire(el, "input", InputEvent, { inputType: "insertText", data: value });
  fire(el, "change");
}

// Chooses options of a plain dropdown.
function select(el, options) {
  focus(el, true);
  for (const option of options) option.selected = true;
  fire(el, "input");
  fire(el, "change");
  focus(el, false);
}

// A whole click with the mouse, because some pages react to its first part only.
function press(el) {
  for (const [type, Kind] of [["pointerdown", PointerEvent], ["mousedown", MouseEvent],
    ["pointerup", PointerEvent], ["mouseup", MouseEvent]]) fire(el, type, Kind, { button: 0 });
  el.click();
}

// Lists that were already open belong to another field, never to the one being opened.
const strangers = new WeakMap();
const allLists = () => [...document.querySelectorAll("[role=listbox]")].filter(visible);
const linkedLists = (el) => elementsOf(el.getAttribute("aria-controls") || el.getAttribute("aria-owns"));

// The options of an open dropdown.
function menuOptions(el) {
  const linked = linkedLists(el);
  const lists = linked.length ? linked
    : allLists().filter((l) => !strangers.get(el)?.has(l) && !l.closest("[class*=iti__]"));
  return lists.filter(visible).flatMap((l) => [...l.querySelectorAll("[role=option]")])
    .filter((o) => visible(o) && o.getAttribute("aria-disabled") !== "true" && clean(o.textContent));
}

// Opens a dropdown and returns its options.
async function openMenu(el) {
  if (linkedLists(el).length && menuOptions(el).length) return menuOptions(el);
  strangers.set(el, new Set(allLists()));
  focus(el, true);
  press(el); // the whole click, because sites differ in which part opens the menu
  // A button that says it has a list will show one, even if the page is slow. Others may have none.
  return await until(() => menuOptions(el).length && menuOptions(el), el.matches(MENU_BUTTON) ? 3000 : 400) || [];
}

// Closes a dropdown without choosing anything.
async function closeMenu(el) {
  if (el.getAttribute("aria-expanded") === "true") pressKey(el, "Escape", 27);
  focus(el, false);
  await until(() => !menuOptions(el).length, 1000);
}

// Types into a search-as-you-type field and returns what the page suggests.
async function search(id, text) {
  const { el } = fields.get(id);
  const old = new Set(textsOf(menuOptions(el)));
  strangers.set(el, new Set(allLists()));
  focus(el, true);
  setValue(el, text);
  let last = "";
  const suggestions = () => {
    const now = textsOf(menuOptions(el));
    const settled = now.length && now.join("|") === last && now.some((o) => !old.has(o));
    last = now.join("|");
    return settled && now;
  };
  if (!el.matches(SEARCH)) return await until(suggestions, 4000) || [];
  const found = await until(suggestions, 700);
  if (found) return found;
  if (el.value !== text) setValue(el, text); // some empty themselves shortly after losing the focus
  // Workday's search field only searches after Enter. Nothing can be submitted meanwhile.
  pressKey(el, "Enter", 13, ["keydown", "keypress", "keyup"]);
  return await until(suggestions, 2500) || textsOf(menuOptions(el));
}

// Empties a search field for which nothing suitable was suggested.
async function clearSearch(id) {
  const { el } = fields.get(id);
  setValue(el, "");
  await closeMenu(el);
}

let busy = 0; // actions that are running

// Runs an action while no form on the page can be submitted.
async function withoutSubmitting(action) {
  busy++;
  const block = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  window.addEventListener("submit", block, true);
  try { return await action(); } finally {
    await wait(50);
    window.removeEventListener("submit", block, true);
    busy--;
  }
}

const REFUSED = "The page did not accept the choice";

// Enters the answer in a field. Returns what went wrong, or "".
async function enter(id, values) {
  const field = fields.get(id);
  if (!field.el.isConnected) return "The field disappeared from the page";
  if (field.date) return await dates.enter(field.date, values[0]);
  const way = field.members ? tick : field.combo ? pick : field.el.tagName === "SELECT" ? choose : write;
  return await way(field, values);
}

// Radios, checkboxes and Yes/No buttons.
async function tick({ options }, values) {
  for (const [text, box] of options) {
    if (!values.includes(text) || isOn(box)) continue;
    box.click();
    await wait(30);
    if (!isOn(box)) return REFUSED;
  }
  return "";
}

// A dropdown that the page built itself.
async function pick({ el }, [value]) {
  const now = menuOptions(el);
  const option = (now.length ? now : await openMenu(el)).find((o) => clean(o.textContent) === value);
  if (!option) { await closeMenu(el); return "The option was not in the menu"; }
  press(option);
  const shown = await until(() => comboValue(el) || (!el.matches(MENU_BUTTON) && clean(el.textContent)), 600);
  if (el.isConnected) await closeMenu(el);
  return shown ? "" : REFUSED;
}

// A plain dropdown.
function choose({ el, options }, values) {
  select(el, [...options].filter(([text]) => values.includes(text)).map(([, option]) => option));
  return values.every((v) => options.get(v)?.selected) ? "" : REFUSED;
}

// Text.
async function write({ el, kind }, [value]) {
  focus(el, true);
  setValue(el, value);
  focus(el, false);
  await wait(30);
  // Phone fields may add spaces or brackets; anything else must stay as entered.
  const same = kind === "tel" ? el.value.replace(/\D/g, "").endsWith(value.replace(/\D/g, "").slice(-7))
    : el.value.trim() === value.trim().replace(/\r\n/g, "\n");
  return same ? "" : "The page changed or refused the value";
}

// Attaches the resume, then waits for the page to finish handling it.
async function attach(id, file) {
  const { el } = fields.get(id);
  const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
  const accept = el.accept.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);
  const extension = "." + file.name.split(".").pop().toLowerCase();
  if (accept.length && !accept.some((a) => a === extension || a === file.type || a === "*/*" ||
      (a.endsWith("/*") && file.type.startsWith(a.slice(0, -1))))) {
    return `This field does not accept ${extension} files`;
  }
  const list = new DataTransfer();
  list.items.add(new File([bytes], file.name, { type: file.type }));
  el.files = list.files;
  fire(el, "input");
  fire(el, "change");
  let changed = Date.now();
  const watch = new MutationObserver(() => { changed = Date.now(); });
  watch.observe(document.body, { childList: true, subtree: true, attributes: true });
  await until(() => Date.now() - changed > 1500, 10000);
  watch.disconnect();
  return "";
}

// Finds the fields of the form, and says for each what it asks and which options it has.

const fields = new Map(); // id -> { kind, el, options: Map(text -> element) }
const ids = new WeakMap(); // element -> id, so an element keeps its id between scans
let nextId = 1;

// Gives an element an id that stays the same, and keeps what is known about its field.
function remember(el, field) {
  if (!ids.has(el)) ids.set(el, String(nextId++));
  const id = ids.get(el);
  fields.set(id, { ...fields.get(id), ...field, el });
  return id;
}

const toggleType = (el) => el.matches("button[aria-pressed]") ? "button"
  : el.getAttribute("role") || el.type;
const isOn = (el) => el.checked === true || el.getAttribute("aria-checked") === "true" ||
  el.getAttribute("aria-pressed") === "true";

// Radios, checkboxes and Yes/No buttons, grouped by the question they belong to.
function toggleGroups() {
  const all = [...document.querySelectorAll(
    "input[type=radio], input[type=checkbox], [role=radio], [role=checkbox], button[aria-pressed]")]
    .filter((el) => !el.disabled && !el.querySelector("input") &&
      (visible(el) || [...(el.labels || [])].some(visible)));
  const groups = new Map();
  all.forEach((el, i) => {
    const type = toggleType(el);
    const box = el.closest("fieldset, [role=radiogroup], [role=group]");
    const boxed = box && [...box.querySelectorAll(CONTROLS)].filter(visible)
      .every((c) => toggleType(c) === type || type !== "button" && c.type === "text");
    let key = i;
    // Boxes with the same name and the same text are one question in several blocks.
    const text = type === "checkbox" && ownLabel(el);
    if (el.name && all.some((o) => o !== el && o.name === el.name && o.type === type &&
        o.form === el.form && (!text || ownLabel(o) !== text))) key = `${type} ${el.name}`;
    else if (boxed) key = box;
    if (type === "button" && !boxed) return; // a toolbar button, not an answer
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(el);
  });
  return [...groups.values()];
}

// Whether the page marks a field as the applicant's own name, email or phone.
function ownDetail(el) {
  const token = (el.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).pop();
  if (["name", "email", "tel"].includes(token)) return token;
  return ["email", "tel"].includes(el.type) &&
    document.querySelectorAll(`input[type=${el.type}]`).length === 1 ? el.type : null;
}

const SEARCH = "[data-automation-id=searchBox], [data-automation-id=multiSelectContainer] input:not([type=hidden])"; // Workday's search field, with the choices as chips
const CHIPS = "[data-automation-id=selectedItem], [class*=multi-value__label], [class*=multiValueLabel]";
const comboBox = (el) => el.closest("[data-automation-id=multiSelectContainer]") ||
  el.closest("[class*=control]") || el.parentElement;
const chipsOf = (el) => [...comboBox(el).querySelectorAll(CHIPS)].map((c) => clean(c.textContent)).filter(Boolean);
// What a dropdown shows before anything is chosen, such as "Select One".
const PLACEHOLDER = /^[\W_]*$|^(please |bitte )?(select|choose|pick|auswählen|wählen|seleccion|selecion|elegir|elija|sélectionne|choisi|selezion|scegli|kies)/i;
// What a dropdown or search field shows as chosen, or "".
function comboValue(el) {
  if (el.matches(MENU_BUTTON)) {
    const text = clean(el.textContent);
    return el.getAttribute("value") === "" || PLACEHOLDER.test(text) ? "" : text;
  }
  const chips = chipsOf(el);
  if (chips.length) return chips.join(", ");
  if (el.value) return clean(el.value);
  const chosen = comboBox(el).querySelector(
    "[class*=single-value], [class*=singleValue], [class*=multi-value], [class*=multiValue]");
  return chosen ? clean(chosen.textContent) : "";
}

// The heading of the box around a field, and the block it belongs to.
function surroundings(el, text) {
  let group = "";
  for (let box = el.closest(BOX); box && !group; box = box.parentElement?.closest(BOX)) {
    const name = nameOfBox(box);
    if (name && label(name) !== label(text)) group = name;
  }
  const block = blocks.findLast((b) => b.box.contains(el));
  const section = block?.section || [...sections.values()].find((s) => inSection(s, el));
  return { group: group.slice(0, 200), section: section?.label || "", row: block ? block.row : -1 };
}

// Lists the radios, checkboxes and Yes/No buttons, one field for each question.
function scanToggles(add) {
  for (const members of toggleGroups()) {
    const options = new Map();
    for (const el of members) {
      const text = label(ownLabel(el) || el.textContent || nearbyText([el], []) || el.value);
      if (text && !options.has(text)) options.set(text, el);
    }
    const type = toggleType(members[0]);
    const single = members.length === 1;
    if (single && type !== "checkbox") continue;
    const question = groupLabel(members, [...options.keys()]);
    add(members[0], {
      kind: single ? "checkbox" : type === "checkbox" ? "choices" : "choice",
      label: question || [...options.keys()].join(" / "), options, members,
    }, clean([...options].filter(([, el]) => isOn(el)).map(([text]) => text).join(", ")));
  }
}

// The options of a plain dropdown, and what is chosen.
function selectOptions(el) {
  const options = new Map();
  for (const o of el.options) {
    const name = clean(o.textContent);
    if (name && o.value && !o.disabled && !options.has(name)) options.set(name, o);
  }
  const chosen = [...el.selectedOptions].filter((o) => o.value && !o.disabled);
  // A dropdown without an empty choice always has a value; it counts as not yet answered.
  const touched = el.multiple || [...el.options].some((o) => !o.value || o.disabled);
  return [options, touched ? clean(chosen.map((o) => o.textContent).join(", ")) : ""];
}

// Whether a control is not a question: a button, a trap, or a part of something else.
const NO_FIELD = ["hidden", "submit", "button", "reset", "image", "password", "radio", "checkbox", "range", "color"];
const isNoField = (el) => (el.tagName === "INPUT" && NO_FIELD.includes(el.type)) || el.disabled || el.getAttribute("aria-hidden") === "true" ||
  !!el.closest(".iti__country-container, .iti__dropdown-content, [role=listbox], [role=search]"); // phone country picker

// Lists every fillable field. Dropdown menus are opened briefly, because many sites create
// the options only then. Without opening them, this finishes before it returns.
// open: true, false, or "block" to open only those in the block that was added last.
async function scan(open = true, done = []) {
  const found = [];
  const add = (el, field, value) => {
    const id = remember(el, field);
    found.push({
      id, kind: field.kind, label: label(field.label), value,
      options: field.options ? [...field.options.keys()] : [],
      required: !!(el.required || el.getAttribute("aria-required") === "true" || /[*✱]\s*$/.test(field.label)),
      max_length: el.maxLength > 0 ? el.maxLength : null, field: ownDetail(el),
      autocomplete: (el.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).pop() || null,
      ...surroundings(el, field.label),
      top: el.getBoundingClientRect().top + scrollY,
    });
  };

  scanToggles(add);
  const inDates = new Set();
  for (const date of dates.find(CONTROLS)) {
    for (const el of date.members) inDates.add(el);
    add(date.members[0], { kind: date.kind, label: date.label, date }, dates.read(date));
  }

  for (const el of document.querySelectorAll(`input, select, textarea, [role=combobox], ${MENU_BUTTON}`)) {
    if (inDates.has(el) || isNoField(el)) continue;
    const type = el.tagName === "INPUT" ? el.type : "";

    if (type === "file") { // usually hidden behind a button, so visibility does not matter
      // Its own label may only say "Attach", so add what stands around it.
      const text = boxLabel([el]) ||
        [...new Set([ownLabel(el), nearbyText([el], [])])].filter(Boolean).join(" - ") || el.name;
      add(el, { kind: "file", label: text }, el.files.length ? el.files[0].name : "");
      continue;
    }
    const menu = el.matches(MENU_BUTTON);
    if (menu && el.closest("nav, header, footer, [role=navigation], [role=banner]")) continue; // such as the site's language
    const combo = menu || el.matches(`[role=combobox], [aria-autocomplete=list], ${SEARCH}`);
    // Invisible fields are traps for bots or not needed yet.
    if (!visible(combo && !menu ? comboBox(el) : el) || (el.readOnly && !combo)) continue;
    // The name of a dropdown button can include its current value, so what is written next to it is better.
    const text = menu || el.matches(SEARCH) ? clean([...el.labels].map(textOnly).join(" ")) || nearbyText([el], []) || ownLabel(el)
      : ownLabel(el) || nearbyText([el], []) || el.placeholder || el.name || el.id;
    if (!text) continue;

    if (el.tagName === "SELECT") {
      const [options, chosen] = selectOptions(el);
      add(el, { kind: el.multiple ? "choices" : "choice", label: text, options }, chosen);
    } else if (combo) {
      const value = comboValue(el);
      let texts = [];
      const wanted = open === "block" ? blocks.at(-1).box.contains(el) : open && !done.includes(ids.get(el));
      if (wanted && !value && !el.matches(SEARCH)) { // that one shows nothing before a search
        texts = (await openMenu(el)).map((o) => clean(o.textContent)).filter((t) => !menu || !PLACEHOLDER.test(t));
        await closeMenu(el);
      }
      const before = fields.get(ids.get(el));
      const options = texts.length || !before ? new Map(texts.map((t) => [t, null])) : before.options;
      add(el, { kind: options.size || menu ? "choice" : "search", label: text, combo: true, options }, value);
    } else {
      const kind = el.tagName === "TEXTAREA" ? "textarea"
        : ["email", "tel", "url", "number", "date", "month"].includes(type) ? type : "text";
      add(el, { kind, label: text }, clean(el.value));
    }
  }
  return found.sort((a, b) => a.top - b.top);
}

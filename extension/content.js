// Reads the form on the page and enters the answers it is given. It decides nothing itself.
// The panel adds this script to the page only after the user clicks "Fill this form".
// It never clicks a submit button, never presses Enter, and blocks submission while it works.
(() => {
  if (window.applyPorter) return;

  const fields = new Map(); // id -> { kind, el, options: Map(text -> element) }
  const ids = new WeakMap(); // element -> id, so an element keeps its id between scans
  const drafts = new Map(); // id -> the outline the element had before
  const drafted = new Set(); // ids of fields that held a draft at any time
  let nextId = 1;

  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const clean = (text) => (text || "").replace(/\s+/g, " ").trim();
  const label = (text) => clean(text).replace(/[\s*✱]+$/, "");

  async function until(check, ms) {
    for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
      const result = check();
      if (result) return result;
    }
    return check();
  }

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

  const byIds = (list) => clean((list || "").split(/\s+/)
    .map((id) => id && document.getElementById(id)?.textContent).filter(Boolean).join(" "));

  const ownLabel = (el) => clean([...(el.labels || [])].map(textOnly).join(" ")) ||
    byIds(el.getAttribute("aria-labelledby")) || clean(el.getAttribute("aria-label"));

  const CONTROLS = "input:not([type=hidden]), select, textarea, [role=combobox], [role=radio], " +
    "[role=checkbox], button[aria-pressed]";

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

  function boxLabel(members) {
    const box = members[0].closest("fieldset, [role=radiogroup], [role=group]");
    if (box && members.every((m) => box.contains(m))) {
      const text = clean(box.querySelector("legend")?.textContent) ||
        byIds(box.getAttribute("aria-labelledby")) || clean(box.getAttribute("aria-label"));
      if (text) return text;
    }
    return "";
  }
  const groupLabel = (members, optionTexts) => boxLabel(members) || nearbyText(members, optionTexts);

  // ---------- Finding the fields ----------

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
      if (el.name && all.some((o) => o !== el && o.name === el.name && o.type === type &&
          o.form === el.form)) key = `${type} ${el.name}`;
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

  const comboBox = (el) => el.closest("[class*=control]") || el.parentElement;
  function comboValue(el) {
    if (el.value) return clean(el.value);
    const chosen = comboBox(el).querySelector(
      "[class*=single-value], [class*=singleValue], [class*=multi-value], [class*=multiValue]");
    return chosen ? clean(chosen.textContent) : "";
  }

  // Lists every fillable field. Dropdown menus are opened briefly, because many sites create
  // the options only then. Without opening them, this finishes before it returns.
  async function scan(open = true) {
    const found = [];
    const add = (el, field, value) => {
      const id = remember(el, field);
      found.push({
        id, kind: field.kind, label: label(field.label), value,
        options: field.options ? [...field.options.keys()] : [],
        required: !!(el.required || el.getAttribute("aria-required") === "true" || /[*✱]\s*$/.test(field.label)),
        max_length: el.maxLength > 0 ? el.maxLength : null, field: ownDetail(el),
        top: el.getBoundingClientRect().top + scrollY,
      });
    };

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

    for (const el of document.querySelectorAll("input, select, textarea, [role=combobox]")) {
      const type = el.tagName === "INPUT" ? el.type : "";
      if (["hidden", "submit", "button", "reset", "image", "password", "radio", "checkbox", "range",
        "color"].includes(type)) continue;
      if (el.disabled || el.getAttribute("aria-hidden") === "true") continue;
      if (el.closest(".iti__country-container, .iti__dropdown-content, [role=listbox], [role=search]")) continue; // phone country picker

      if (type === "file") { // usually hidden behind a button, so visibility does not matter
        // Its own label may only say "Attach", so add what stands around it.
        const text = boxLabel([el]) ||
          [...new Set([ownLabel(el), nearbyText([el], [])])].filter(Boolean).join(" - ") || el.name;
        add(el, { kind: "file", label: text }, el.files.length ? el.files[0].name : "");
        continue;
      }
      const combo = el.matches("[role=combobox], [aria-autocomplete=list]");
      // Invisible fields are traps for bots or not needed yet.
      if (!visible(combo ? comboBox(el) : el) || (el.readOnly && !combo)) continue;
      const text = ownLabel(el) || nearbyText([el], []) || el.placeholder || el.name || el.id;
      if (!text) continue;

      if (el.tagName === "SELECT") {
        const options = new Map();
        for (const o of el.options) {
          const name = clean(o.textContent);
          if (name && o.value && !o.disabled && !options.has(name)) options.set(name, o);
        }
        const chosen = [...el.selectedOptions].filter((o) => o.value && !o.disabled);
        // A dropdown without an empty choice always has a value; it counts as not yet answered.
        const touched = el.multiple || [...el.options].some((o) => !o.value || o.disabled);
        add(el, { kind: el.multiple ? "choices" : "choice", label: text, options },
          touched ? clean(chosen.map((o) => o.textContent).join(", ")) : "");
      } else if (combo) {
        const value = comboValue(el);
        let texts = [];
        if (open && !value) {
          texts = (await openMenu(el)).map((o) => clean(o.textContent));
          await closeMenu(el);
        }
        const before = fields.get(ids.get(el));
        const options = texts.length || !before ? new Map(texts.map((t) => [t, null])) : before.options;
        add(el, { kind: options.size ? "choice" : "search", label: text, combo: true, options }, value);
      } else {
        const kind = el.tagName === "TEXTAREA" ? "textarea"
          : ["email", "tel", "url", "number", "date", "month"].includes(type) ? type : "text";
        add(el, { kind, label: text }, clean(el.value));
      }
    }
    return found.sort((a, b) => a.top - b.top);
  }

  // ---------- Entering answers ----------

  const fire = (el, type, Kind = Event, more = {}) =>
    el.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, composed: true, ...more }));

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

  function setValue(el, value) {
    // The browser's own setter, because React replaces the one on the element.
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement
      : el.tagName === "SELECT" ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, value);
    fire(el, "input", InputEvent, { inputType: "insertText", data: value });
    fire(el, "change");
  }

  function press(el) {
    for (const [type, Kind] of [["pointerdown", PointerEvent], ["mousedown", MouseEvent],
      ["pointerup", PointerEvent], ["mouseup", MouseEvent]]) fire(el, type, Kind, { button: 0 });
    el.click();
  }

  // Lists that were already open belong to another field, never to the one being opened.
  const strangers = new WeakMap();
  const allLists = () => [...document.querySelectorAll("[role=listbox]")].filter(visible);
  const linkedLists = (el) => (el.getAttribute("aria-controls") || el.getAttribute("aria-owns") || "")
    .split(/\s+/).map((id) => id && document.getElementById(id)).filter(Boolean);

  function menuOptions(el) {
    const linked = linkedLists(el);
    const lists = linked.length ? linked
      : allLists().filter((l) => !strangers.get(el)?.has(l) && !l.closest("[class*=iti__]"));
    return lists.filter(visible).flatMap((l) => [...l.querySelectorAll("[role=option]")])
      .filter((o) => visible(o) && o.getAttribute("aria-disabled") !== "true" && clean(o.textContent));
  }

  async function openMenu(el) {
    if (linkedLists(el).length && menuOptions(el).length) return menuOptions(el);
    strangers.set(el, new Set(allLists()));
    focus(el, true);
    press(el); // the whole click, because sites differ in which part opens the menu
    return await until(() => menuOptions(el).length && menuOptions(el), 400) || [];
  }

  async function closeMenu(el) {
    if (el.getAttribute("aria-expanded") === "true") {
      for (const type of ["keydown", "keyup"]) {
        fire(el, type, KeyboardEvent, { key: "Escape", code: "Escape", keyCode: 27 });
      }
    }
    focus(el, false);
    await until(() => !menuOptions(el).length, 1000);
  }

  // Types into a search-as-you-type field and returns what the page suggests.
  async function search(id, text) {
    const { el } = fields.get(id);
    strangers.set(el, new Set(allLists()));
    focus(el, true);
    setValue(el, text);
    let last = "";
    const options = await until(() => {
      const now = menuOptions(el).map((o) => clean(o.textContent));
      const settled = now.length && now.join("|") === last;
      last = now.join("|");
      return settled && now;
    }, 4000);
    return options || [];
  }

  async function clearSearch(id) {
    const { el } = fields.get(id);
    setValue(el, "");
    await closeMenu(el);
  }

  // Runs an action while no form on the page can be submitted.
  let busy = 0;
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

  async function enter(id, values) {
    const field = fields.get(id);
    const { el, kind, options } = field;
    if (!el.isConnected) return "The field disappeared from the page";

    if (field.members) {
      for (const [text, box] of options) {
        if (values.includes(text) && !isOn(box)) {
          box.click();
          await wait(30);
          if (!isOn(box)) return "The page did not accept the choice";
        }
      }
      return "";
    }
    if (field.combo) {
      let menu = menuOptions(el);
      if (!menu.length) menu = await openMenu(el);
      const option = menu.find((o) => clean(o.textContent) === values[0]);
      if (!option) { await closeMenu(el); return "The option was not in the menu"; }
      press(option);
      await wait(100);
      const shown = comboValue(el) || clean(el.textContent);
      await closeMenu(el);
      return shown ? "" : "The page did not accept the choice";
    }
    focus(el, true);
    if (el.tagName === "SELECT") {
      for (const [text, option] of options) {
        if (values.includes(text)) option.selected = true;
      }
      fire(el, "input");
      fire(el, "change");
      focus(el, false);
      return values.every((v) => options.get(v)?.selected) ? "" : "The page did not accept the choice";
    }
    setValue(el, values[0]);
    focus(el, false);
    await wait(30);
    // Phone fields may add spaces or brackets; anything else must stay as entered.
    const same = kind === "tel" ? el.value.replace(/\D/g, "").endsWith(values[0].replace(/\D/g, "").slice(-7))
      : el.value.trim() === values[0].trim().replace(/\r\n/g, "\n");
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

  // ---------- Drafts waiting for review ----------

  function reviewed(id) {
    const { el } = fields.get(id);
    if (!drafts.has(id)) return;
    el.style.outline = drafts.get(id);
    drafts.delete(id);
    chrome.runtime.sendMessage({ reviewed: id }).catch(() => {}); // the panel may be closed
  }

  function markDraft(id) {
    const { el } = fields.get(id);
    drafts.set(id, el.style.outline);
    drafted.add(id);
    el.style.outline = "3px solid #FCA311";
    const edited = (event) => {
      if (!event.isTrusted) return; // the page or this script, not the user
      el.removeEventListener("input", edited);
      reviewed(id);
    };
    el.addEventListener("input", edited);
  }

  // ---------- Noticing what the user fills in ----------
  // Starts only after the user clicked "Fill this form". A field counts only if the user
  // typed or clicked in it; what the page or this script changes is ignored.

  const PAUSE = 2500; // ms after the last key or click before an answer counts as finished
  const touched = new Map(); // id -> { before: its values until then, at: time of the last action }
  const skipped = new WeakSet(); // controls that are not fields
  let watching = false;
  let lastCombo = null;

  function valuesOf({ el, members, combo, options }) {
    if (members) return [...options].filter(([, box]) => isOn(box)).map(([text]) => text);
    if (el.tagName === "SELECT") {
      return [...el.selectedOptions].filter((o) => o.value && !o.disabled).map((o) => clean(o.textContent));
    }
    if (combo && !el.value) {
      const chips = [...comboBox(el).querySelectorAll("[class*=multi-value__label], [class*=multiValueLabel]")];
      if (chips.length) return chips.map((c) => clean(c.textContent));
    }
    const text = combo ? comboValue(el) : el.value.trim();
    return text ? [text] : [];
  }

  function fieldOf(target) {
    for (const [id, { el, members }] of fields) {
      if ((members || [el]).some((c) => c.contains(target) ||
          [...(c.labels || [])].some((l) => l.contains(target)))) return id;
    }
    for (const [id, { el, combo }] of fields) if (combo && comboBox(el).contains(target)) return id;
    return target.closest("[role=listbox], [role=option]") ? lastCombo : null;
  }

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

  function finished(id) {
    const { el, members } = fields.get(id);
    if (busy || Date.now() - touched.get(id).at < PAUSE) return false;
    if (members || el.tagName === "SELECT") return true;
    // Text that is still being typed is not an answer yet.
    return document.activeElement !== el || !document.hasFocus() || (fields.get(id).combo && !el.value);
  }

  function report(all) {
    const observed = [];
    for (const [id, { before }] of touched) {
      if (!all && !finished(id)) continue;
      const field = fields.get(id);
      const values = valuesOf(field);
      const same = values.join("\n") === before.join("\n");
      // An open dropdown may still get its answer, so keep waiting while the user is in it.
      if (same && !all && document.activeElement === field.el) continue;
      touched.delete(id);
      if (same || !values.length) continue;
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

  window.applyPorter = {
    watch,
    scan: () => withoutSubmitting(scan),
    fill: (id, values) => withoutSubmitting(() => { touched.delete(id); return enter(id, values); }),
    attach: (id, file) => withoutSubmitting(() => attach(id, file)),
    search: (id, text) => withoutSubmitting(() => search(id, text)),
    clearSearch: (id) => withoutSubmitting(() => clearSearch(id)),
    draft: async (id, text) => {
      touched.delete(id);
      const problem = await withoutSubmitting(() => enter(id, [text]));
      if (!problem) markDraft(id);
      return problem;
    },
    reviewed,
    clear: (id) => withoutSubmitting(async () => {
      touched.delete(id);
      setValue(fields.get(id).el, "");
      reviewed(id);
    }),
    show: (id) => {
      const { el } = fields.get(id);
      const target = visible(el) ? el : el.labels?.[0] || el.parentElement;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      el.focus({ preventScroll: true });
    },
    // The job posting, without the form and what is typed in it.
    posting: () => {
      let text = document.body.innerText;
      for (const form of document.forms) text = text.replace(form.innerText, "");
      return `${document.title}\n${text}`.slice(0, 6000);
    },
    // Forms embedded from another site, which need the user's permission.
    embedded: () => [...document.querySelectorAll("iframe")]
      .filter((f) => visible(f) && f.clientHeight > 200 && f.clientWidth > 200 && /^https:/.test(f.src))
      .map((f) => new URL(f.src).origin).filter((o) => o !== location.origin),
  };
})();

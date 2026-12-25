// Reads the form on the page and enters the answers it is given. It decides nothing itself.
// The panel adds this script to the page only after the user clicks "Fill this form".
// It never clicks a button that submits or goes to the next page, and blocks submission while it
// works. The only buttons it clicks are answers, "Add" for a new block, and "Save" inside one.
(() => {
  if (window.applyPorter) return;

  const fields = new Map(); // id -> { kind, el, options: Map(text -> element) }
  const ids = new WeakMap(); // element -> id, so an element keeps its id between scans
  const drafts = new Map(); // id -> the outline the element had before
  const sections = new Map(); // id -> { label, box, heading, button }: lists to which blocks can be added
  const blocks = []; // { section, row, box }: the blocks for one job, school and so on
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

  const byIds = (list, own) => clean((list || "").split(/\s+/)
    .map((id) => id && id !== own && document.getElementById(id)?.textContent).filter(Boolean).join(" "));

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
  function boxLabel(members) {
    const box = members[0].closest(BOX);
    return box && members.every((m) => box.contains(m)) ? nameOfBox(box) : "";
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

    const inDates = new Set();
    for (const date of dates.find(CONTROLS)) {
      for (const el of date.members) inDates.add(el);
      add(date.members[0], { kind: date.kind, label: date.label, date }, dates.read(date));
    }

    for (const el of document.querySelectorAll(`input, select, textarea, [role=combobox], ${MENU_BUTTON}`)) {
      if (inDates.has(el)) continue;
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

  const dates = window.applyPorterDates({ clean, label, visible, until, wait, fire, setValue, focus, press, ownLabel, nearbyText, textOnly });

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
    // A button that says it has a list will show one, even if the page is slow. Others may have none.
    return await until(() => menuOptions(el).length && menuOptions(el), el.matches(MENU_BUTTON) ? 3000 : 400) || [];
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
    const old = new Set(menuOptions(el).map((o) => clean(o.textContent)));
    strangers.set(el, new Set(allLists()));
    focus(el, true);
    setValue(el, text);
    let last = "";
    const suggestions = () => {
      const now = menuOptions(el).map((o) => clean(o.textContent));
      const settled = now.length && now.join("|") === last && now.some((o) => !old.has(o));
      last = now.join("|");
      return settled && now;
    };
    if (!el.matches(SEARCH)) return await until(suggestions, 4000) || [];
    const found = await until(suggestions, 700);
    if (found) return found;
    if (el.value !== text) setValue(el, text); // some empty themselves shortly after losing the focus
    // Workday's search field only searches after Enter. Nothing can be submitted meanwhile.
    for (const type of ["keydown", "keypress", "keyup"]) fire(el, type, KeyboardEvent, { key: "Enter", code: "Enter", keyCode: 13 });
    return await until(suggestions, 2500) || menuOptions(el).map((o) => clean(o.textContent));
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
    if (field.date) return await dates.enter(field.date, values[0]);
    if (field.combo) {
      let menu = menuOptions(el);
      if (!menu.length) menu = await openMenu(el);
      const option = menu.find((o) => clean(o.textContent) === values[0]);
      if (!option) { await closeMenu(el); return "The option was not in the menu"; }
      press(option);
      const shown = await until(() => comboValue(el) || (!el.matches(MENU_BUTTON) && clean(el.textContent)), 600);
      if (el.isConnected) await closeMenu(el);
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

  // ---------- Blocks to add, such as one for each job ----------
  // Many forms show the fields of a job or a school only after a click on "Add".

  const BUTTONS = "button, [role=button], a:not([href]), a[href='#'], input[type=button]";
  const ADD = /^[+\s]*(add|new|añadir|agregar|ajouter|aggiungi|adicionar|toevoegen|dodaj)(?![\p{L}])|hinzufügen$/iu;
  const ANOTHER = /^[+\s]*(add|new|añadir|agregar|ajouter|aggiungi|adicionar|toevoegen|dodaj)\s*(another|more|an?|new|item|entry|otra|otro|un|une|autre|nuovo|nuova)?(?![\p{L}])|hinzufügen$|^weitere[rs]?\s/giu;
  const SAVE = /^(save|done|ok|add|update|confirm|guardar|listo|enregistrer|speichern|fertig|salva|salvar|opslaan)( (entry|this|item|changes|experience|education|position|job|school|project|certification))?$/i;
  const SAVED = /^(edit|delete|remove|editar|eliminar|modifier|supprimer|bearbeiten|löschen|modifica|elimina|remover)(?![\p{L}])/iu;
  const textOf = (el) => clean(el.textContent || el.value) || clean(el.getAttribute("aria-label"));
  const buttonsIn = (box, words) => [...box.querySelectorAll(BUTTONS)].filter((b) => visible(b) && !b.disabled && words.test(textOf(b)));
  const controlsIn = (box) => [...box.querySelectorAll(CONTROLS)].filter(visible);

  const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  // Whether an element is in a list: between its heading and its button. The box alone does not
  // say so, because on some pages it is the whole form.
  function inSection({ box, heading, button }, el) {
    if (!box.contains(el)) return false;
    return (!heading?.isConnected || heading.contains(button) || follows(heading, el)) && (!button.isConnected || follows(el, button));
  }

  // The heading above a button, and the box that holds both.
  function headingOf(button) {
    for (let box = button.parentElement; box && box !== document.body; box = box.parentElement) {
      const named = box.matches(BOX) && nameOfBox(box);
      const above = [...box.querySelectorAll("h1, h2, h3, h4, h5, h6, legend, [role=heading]")]
        
        // Not those of a block that is there already, such as "End date" or "Employment 1".
        .filter((h) => visible(h) && follows(h, button) && !/\d$/.test(clean(h.textContent)) && (!h.closest(BOX) || h.closest(BOX).contains(button)));
      if (named || above.length) return { box, heading: above.at(-1), label: label(named || above.at(-1).textContent) };
    }
    return null;
  }

  const hasValue = (c) => c.matches(MENU_BUTTON) ? comboValue(c) : isOn(c) || (c.value && !/^(radio|checkbox)$/.test(c.type) && c.tagName !== "SELECT");

  // Lists what can be added, and whether something is there already.
  function findSections() {
    const found = [];
    for (const button of buttonsIn(document, ADD)) {
      if (button.closest("nav, header, footer, [role=dialog]") || textOf(button).length > 60) continue;
      const heading = headingOf(button);
      const own = label(textOf(button).replace(ANOTHER, ""));
      if (!heading) continue;
      // Several "Add" buttons under one heading: then only the text of the button says which.
      const between = buttonsIn(heading.box, ADD).filter((b) => b !== button && follows(b, button) && (!heading.heading || follows(heading.heading, b)));
      const alone = !between.length;
      let { box } = heading;
      if (!alone) {
        if (!own) continue;
        box = button.parentElement;
      }
      const old = [...sections].find(([, s]) => s.box === box && s.button === button);
      const id = old ? old[0] : `s${nextId++}`;
      const section = { ...old?.[1], label: alone ? heading.label : own, box, button, heading: alone ? heading.heading : between.at(-1) };
      sections.set(id, section);
      const controls = controlsIn(box).filter((c) => inSection(section, c));
      const taken = controls.length ? controls.some(hasValue) : buttonsIn(box, SAVED).some((b) => inSection(section, b));
      found.push({ id, label: section.label, button: own, taken, open: controls.length });
    }
    return found;
  }

  // The button that adds a block. The page may have built it again, often as "Add another".
  function addButton(section) {
    if (section.button.isConnected && visible(section.button)) return section.button;
    const again = buttonsIn(document, ADD).filter((b) => !blocks.some((x) => x.box.contains(b)))
      .map((button) => ({ button, ...headingOf(button) })).filter((h) => h.box && (h.box === section.box || h.label === section.title)).at(-1);
    if (again) Object.assign(section, { box: again.box, button: again.button, heading: again.heading });
    return again?.button;
  }

  // The box around the fields of one block, with everything else that belongs to it.
  function blockAround(controls, section) {
    const others = controlsIn(document).filter((c) => !controls.includes(c));
    let box = controls[0];
    while (!controls.every((c) => box.contains(c))) box = box.parentElement;
    for (let up = box.parentElement; up && up !== document.body && up !== section.box && !up.contains(section.box); up = up.parentElement) {
      if (others.some((c) => up.contains(c)) || buttonsIn(up, ADD).some((b) => !SAVE.test(textOf(b)))) break;
      box = up;
    }
    return box;
  }

  // The boxes in a list that are numbered, such as "Work Experience 2". A page can start with some.
  function openBlocks(section) {
    const found = [...section.box.querySelectorAll(BOX)].filter((b) => inSection(section, b) && /\d$/.test(nameOfBox(b)) && controlsIn(b).length);
    return found.filter((b) => !found.some((o) => o !== b && o.contains(b)));
  }

  // Opens a block for one entry. Returns what went wrong, or "".
  async function addBlock(id, row, label) {
    const section = sections.get(id);
    section.title ??= section.label;
    section.label = label;
    const button = await until(() => addButton(section), 1500);
    const waiting = openBlocks(section);
    let fresh = waiting.length ? controlsIn(waiting[row] || document.createElement("i"))
      : row === 0 ? controlsIn(section.box).filter((c) => inSection(section, c)) : [];
    if (!fresh.length) { // otherwise an empty block is open already
      const before = new Set(controlsIn(document));
      if (!button) return "The page offers no way to add another one";
      press(button);
      const added = () => controlsIn(document).filter((c) => !before.has(c));
      await until(() => added().length, 3000);
      for (let count = -1; count !== added().length;) { count = added().length; await wait(150); }
      fresh = added();
      if (!fresh.length) return "Nothing opened after a click on “Add”";
    }
    blocks.push({ section, row, box: blockAround(fresh, section) });
    return "";
  }

  // Some pages want each block to be saved before the next one can be added.
  async function closeBlock() {
    const { box } = blocks.at(-1);
    const button = box.isConnected && buttonsIn(box, SAVE).at(-1);
    if (!button) return "";
    press(button);
    const closed = await until(() => !box.isConnected || !controlsIn(box).length, 2500);
    return closed ? "" : "The page did not save this entry yet. Complete it and save it yourself";
  }

  // ---------- Where in the application this page is ----------

  function step() {
    const now = document.querySelector("[data-automation-id=progressBarActiveStep], [aria-current=step]");
    if (!now) return null;
    const all = document.querySelectorAll("[data-automation-id^=progressBar][data-automation-id$=Step]");
    const steps = all.length > 1 ? [...all] : [...(now.closest("ol, ul")?.children || [])];
    const at = steps.findIndex((s) => s.contains(now) || now.contains(s));
    return at < 0 || steps.length < 2 ? null : { now: at + 1, total: steps.length };
  }

  // Pages that load slowly show their fields later.
  const ready = (form) => until(() => ![...document.querySelectorAll("[aria-busy=true]")].some(visible) &&
    (!form || controlsIn(document).length), 5000);

  // ---------- Drafts waiting for review ----------

  const COLORS = { draft: "#FCA311", warned: "#D64545" };
  const edits = new Set(); // elements whose edits are reported already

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

  function fieldOf(target) {
    for (const [id, { el, members, date }] of fields) {
      if (date && target.closest("[data-automation-id=dateInputWrapper]")?.contains(el)) return id; // its text or calendar
      if ((members || date?.members || [el]).some((c) => c.contains(target) ||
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
    const { el, members, date } = fields.get(id);
    if (busy || Date.now() - touched.get(id).at < PAUSE) return false;
    if (members || el.tagName === "SELECT" || el.matches(MENU_BUTTON)) return true;
    if (date) return !date.members.includes(document.activeElement) || !document.hasFocus();
    // Text that is still being typed is not an answer yet.
    return document.activeElement !== el || !document.hasFocus() || (fields.get(id).combo && !el.value);
  }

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
    scan: (open, done) => withoutSubmitting(() => scan(open ?? true, done ?? [])),
    address: () => location.href,
    fill: (id, values) => withoutSubmitting(() => { touched.delete(id); return enter(id, values); }),
    attach: (id, file) => withoutSubmitting(() => attach(id, file)),
    search: (id, text) => withoutSubmitting(() => search(id, text)),
    clearSearch: (id) => withoutSubmitting(() => clearSearch(id)),
    draft: async (id, text, state) => {
      touched.delete(id);
      const problem = await withoutSubmitting(() => enter(id, [text]));
      if (!problem) markDraft(id, state);
      return problem;
    },
    markDraft,
    sections: findSections,
    addBlock: (id, row, name) => withoutSubmitting(() => addBlock(id, row, name)),
    closeBlock: () => withoutSubmitting(closeBlock),
    step,
    ready,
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
      return `${document.title}\n${text}`.slice(0, 12000);
    },
    // Forms embedded from another site, which need the user's permission.
    embedded: () => [...document.querySelectorAll("iframe")]
      .filter((f) => visible(f) && f.clientHeight > 200 && f.clientWidth > 200 && /^https:/.test(f.src))
      .map((f) => new URL(f.src).origin).filter((o) => o !== location.origin),
  };
})();

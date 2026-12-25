// Finds and fills in date fields of any kind: split into boxes or dropdowns, one box with a format
// such as MM/DD/YYYY, boxes that only react to keys (Workday), and calendars to click in.
// Python gives dates as 2027-02-01, 2027-02 or 2027. This file only finds out how the page wants
// them, and afterwards checks what the page shows. If it cannot tell day from month, it says so.
const dates = (() => {
  const PARTS = ["year", "month", "day"];
  const LANGUAGES = [...new Set([document.documentElement.lang, navigator.language, "en", "es", "fr", "de", "it", "pt", "nl", "pl"]
    .filter((l) => { try { return l && Intl.getCanonicalLocales(l); } catch { return false; } }))];
  const plain = (text) => clean(text).toLowerCase().replace(/\.$/, "");

  // Name of a month -> its number, in the page's language and the common ones.
  const MONTHS = new Map();
  for (const language of LANGUAGES) for (const month of ["long", "short"]) for (const more of [{}, { day: "numeric" }]) {
    const format = new Intl.DateTimeFormat(language, { month, ...more, timeZone: "UTC" });
    for (let i = 0; i < 12; i++) {
      const name = plain(format.formatToParts(Date.UTC(2024, i, 1)).find((p) => p.type === "month").value);
      if (/\p{L}/u.test(name) && !MONTHS.has(name)) MONTHS.set(name, i + 1);
    }
  }
  MONTHS.set("sept", 9);
  const wordsOf = (text) => clean(text).toLowerCase().match(/\p{L}+|\d+/gu) || [];

  const digits = (text) => /^\s*\d{1,4}\s*$/.test(text || "") ? Number(text) : null;
  const split = (iso) => { const [year, month, day] = iso.split("-").map(Number); return { year, month, day }; };

  // Whether a text says this date, in any order and wording.
  function says(text, iso) {
    const { year, month, day } = split(iso);
    const found = wordsOf(text);
    const numbers = found.filter((w) => /^\d+$/.test(w)).map(Number);
    const take = (n) => { const i = numbers.indexOf(n); if (i >= 0) numbers.splice(i, 1); return i >= 0; };
    if (!take(year) && !take(year % 100)) return false;
    if (month && !found.some((w) => MONTHS.get(w) === month) && !take(month)) return false;
    return !day || take(day);
  }

  // ---------- One box: which format it wants ----------

  const Y = "yyyy|jjjj|aaaa|rrrr|åååå|гггг|yy", M = "m{1,4}|м{1,2}", D = "dd?|tt|jj|gg|дд", S = "[\\s./,\\-]{0,2}";
  const MASKS = [[D, M, Y], [M, D, Y], [Y, M, D], [M, Y], [Y, M]].map((p, i) => [
    [["day", "month", "year"], ["month", "day", "year"], ["year", "month", "day"], ["month", "year"], ["year", "month"]][i],
    new RegExp(`(?<![\\p{L}\\p{N}])${p.map((x) => `(${x})`).join(`(${S})`)}(?![\\p{L}\\p{N}])`, "iu")]);

  // { order, tokens, separators } from a text such as "MM/DD/YYYY" or an example such as "31.12.2024".
  function maskIn(text) {
    text = clean(text);
    if (!text || /\bhh?\s*[:.]\s*mm/i.test(text)) return null; // the time is not known
    for (const [order, pattern] of MASKS) {
      const found = pattern.exec(text);
      if (found) return { order, tokens: order.map((_, i) => found[1 + 2 * i]), separators: order.slice(1).map((_, i) => found[2 + 2 * i]) };
    }
    const sample = /(?<![\d./-])(\d{1,4})([./-])(\d{1,4})(?:\2(\d{4}))?(?![\d./-])/.exec(text) || /(?<!\d)(\d{4})-(\d\d)-(\d\d)(?!\d)/.exec(text);
    if (!sample) return null;
    const [, a, sep, b, c] = sample;
    const token = (n, part) => part === "year" ? "yyyy" : (part === "month" ? "m" : "d").repeat(n.length);
    const make = (order, numbers) => ({ order, tokens: order.map((p, i) => token(numbers[i], p)), separators: order.slice(1).map(() => sep) });
    if (c) return +a > 12 && +b <= 12 ? make(["day", "month", "year"], [a, b, c]) : +b > 12 && +a <= 12 ? make(["month", "day", "year"], [a, b, c]) : null;
    const iso = /(?<!\d)(\d{4})([./-])(\d\d)\2(\d\d)(?!\d)/.exec(text);
    if (iso) return { order: ["year", "month", "day"], tokens: ["yyyy", "mm", "dd"], separators: [iso[2], iso[2]] };
    return b.length === 4 && +a <= 12 && +b > 1900 ? make(["month", "year"], [a, b]) : a.length === 4 && +b <= 12 && +a > 1900 ? make(["year", "month"], [a, b]) : null;
  }

  // A date in the format that a box wants.
  function written({ order, tokens, separators }, iso) {
    const date = split(iso);
    return order.map((part, i) => {
      const size = tokens[i].length;
      let text = String(date[part]);
      if (part === "year") text = size === 2 ? text.slice(-2) : text;
      else if (part === "month" && size > 2) {
        text = new Intl.DateTimeFormat(document.documentElement.lang || "en", { month: size === 3 ? "short" : "long", timeZone: "UTC" }).format(Date.UTC(2024, date.month - 1, 1));
      } else text = text.padStart(size, "0");
      return (i ? separators[i - 1] : "") + text;
    }).join("");
  }

  // The date in a box with a known format as 2027-02-01, or the text itself.
  function readText(text, mask) {
    let parts = clean(text).match(/\p{L}+|\d+/gu) || [];
    if (parts.length === 1 && mask && !mask.separators.join("")) { // 20270201
      let at = 0;
      parts = mask.tokens.map((t) => parts[0].slice(at, at += t.length)).filter(Boolean);
    }
    if (!mask || parts.length !== mask.order.length) return clean(text);
    const date = Object.fromEntries(mask.order.map((p, i) => [p, digits(parts[i]) ?? MONTHS.get(plain(parts[i]))]));
    if (date.year < 100) date.year += 2000;
    return mask.order.every((p) => date[p]) ? PARTS.filter((p) => date[p]).map((p) => String(date[p]).padStart(2, "0")).join("-") : clean(text);
  }

  const PICKER = /date-?_?picker|datepicker|flatpickr|date-?input|calendar/i;
  const CALENDAR_BUTTON = /calendar|kalender|calendrier|calendario|calendário|choose date|pick a date|select date|open date/i;
  const classOf = (el) => String(el?.getAttribute?.("class") || "");
  // The button next to a box that opens a calendar, or null.
  function calendarButton(el) {
    for (let box = el.parentElement, i = 0; box && i < 4; box = box.parentElement, i++) {
      if (box.querySelectorAll("input:not([type=hidden]), select, textarea").length > 3) return null;
      const found = [...box.querySelectorAll("button, [role=button], a, [class*=calendar i]")].find((b) => b !== el && visible(b) && !b.contains(el) &&
        CALENDAR_BUTTON.test([b.getAttribute("aria-label"), b.title, b.dataset.automationId === "dateIcon" ? "calendar" : "", classOf(b), b.querySelector("svg")?.getAttribute("class")].join(" ")));
      if (found) return found;
    }
    return null;
  }

  // ---------- Finding date fields ----------

  const NAMES = { month: /^(mm?|month|monat|mes|mois|mese|mês|maand|miesiąc)$/i, day: /^(dd?|tt|jj|gg|day|tag|día|jour|giorno|dia|dag|dzień)$/i,
    year: /^(yyyy|jjjj|aaaa|rrrr|year|jahr|año|année|anno|ano|jaar|rok)$/i };
  const PARTED = "input, select, [role=spinbutton]";

  // Which part of a date a control is for: "year", "month", "day" or null.
  function partOf(el) {
    if (el.tagName === "INPUT" && !["text", "number", "tel"].includes(el.type)) return null;
    const own = el.dataset.automationId?.match(/^dateSection(Month|Day|Year)/)?.[1];
    if (own) return own.toLowerCase();
    const names = [el.getAttribute("placeholder"), el.dataset.type, el.dataset.placeholder, el.getAttribute("aria-label")?.split(",")[0],
      ...[...(el.labels || [])].map(textOnly)].map((t) => label(t || ""));
    const named = PARTS.find((part) => names.some((n) => NAMES[part].test(n)));
    if (el.tagName !== "SELECT") return named || null;
    const texts = [...el.options].filter((o) => o.value && !o.disabled).map((o) => clean(o.textContent));
    const numbers = texts.map(digits);
    if (texts.length === 12 && texts.every((t, i) => MONTHS.has(plain(t)) || numbers[i] === i + 1)) return "month";
    if (texts.length >= 28 && texts.length <= 31 && numbers.every((n, i) => n === i + 1)) return "day";
    return texts.length > 2 && numbers.every((n) => n > 1899 && n < 2200) ? "year" : null;
  }

  // Workday's boxes are invisible, with the text above them, so the box around them counts.
  function shown(el) {
    if (visible(el)) return true;
    if (el.getAttribute("role") !== "spinbutton" || getComputedStyle(el).display === "none") return false;
    return visible(el.closest("[data-automation-id=dateInputWrapper], [role=group]"));
  }

  // The text with which a page announces the value, such as "current value is MM/YYYY".
  const ANNOUNCED = /(^|\s)((mm|dd|tt|jj|\d{1,2})[\s./-]*)*(yyyy|jjjj|aaaa|\d{4})$/i;
  const GROUPS = "fieldset, [role=group], [role=radiogroup]";
  // The question that a date field asks.
  function nameOf(members, controls) {
    const everything = (box) => [...box.querySelectorAll(controls)].filter((c) => visible(c) && !members.includes(c) && !members.some((m) => m.contains(c)));
    for (let box = members[0].closest(GROUPS); box; box = box.parentElement?.closest(GROUPS)) {
      if (!members.every((m) => box.contains(m))) continue;
      if (everything(box).length) break;
      const legend = box.querySelector("legend");
      const names = [legend && textOnly(legend), ...(box.getAttribute("aria-labelledby") || "").split(/\s+/)
        .map((id) => id && document.getElementById(id)).filter(Boolean).map((e) => clean(e.textContent)), box.getAttribute("aria-label")];
      const name = names.map((n) => clean(n)).find((n) => n && (!ANNOUNCED.test(n) || n === clean(legend?.textContent)));
      if (name) return name;
    }
    if (members.length === 1 && !partOf(members[0])) return ownLabel(members[0]) || nearbyText(members, []);
    const near = nearbyText(members, members.flatMap((m) => m.tagName === "SELECT" ? [...m.options].map((o) => clean(o.textContent)) : []));
    return clean(near.replace(/current value is\s*[\w/.-]+/i, " ").replace(/(\s*(mm|dd|yyyy|[./-]))+\s*$/i, "")) ||
      (members.length === 1 ? ownLabel(members[0]) : "");
  }

  // Finds every date field on the page.
  //   parts    { month, day, year } if there is a control for each, otherwise
  //   el       the only control, with mask (its format) and picker (whether it opens a calendar)
  //   members  all its controls
  //   kind     "date", "month" or "year"
  function find(controls) {
    const split = findSplit(controls);
    const taken = new Set(split.flatMap((d) => d.members));
    const boxes = findBoxes(controls, taken);
    return [...split, ...boxes, ...findButtons(controls, taken, [...split, ...boxes])].filter((d) => d.label);
  }

  // Dates with a control for each part.
  function findSplit(controls) {
    const all = [...document.querySelectorAll(PARTED)].filter((el) => !el.disabled && el.getAttribute("aria-disabled") !== "true" &&
      el.getAttribute("aria-hidden") !== "true" && !el.closest("[role=dialog] [class*=calendar i], [class*=flatpickr-calendar]") && shown(el));
    const parts = new Map(all.map((el) => [el, partOf(el)]));
    const groups = new Map(); // box -> { month, day, year }
    for (const [el, part] of parts) {
      if (!part) continue;
      let box = el.parentElement;
      const inside = () => [...box.querySelectorAll(`${controls}, [role=spinbutton]`)].filter((c) => parts.has(c) || visible(c));
      while (box !== document.body && inside().length < 2) box = box.parentElement;
      const found = inside().map((c) => parts.get(c) ?? null);
      const alone = found.length > 3 || found.includes(null) || new Set(found).size < found.length;
      if (alone && (part !== "year" || el.tagName === "SELECT")) continue; // a dropdown alone is an ordinary question
      if (alone) groups.set(el, { year: el });
      else groups.set(box, { ...groups.get(box), [part]: el });
    }
    return [...groups.values()].filter((g) => g.year).map((g) => {
      const members = Object.values(g);
      return { parts: g, members, kind: g.day ? "date" : g.month ? "month" : "year", label: nameOf(members, controls) };
    });
  }

  // Dates that are one box to type in.
  function findBoxes(controls, taken) {
    const dates = [];
    for (const el of document.querySelectorAll("input")) {
      if (taken.has(el) || !["text", "tel", "search"].includes(el.type) || el.disabled || !visible(el) || el.closest("[role=combobox]:not(input)")) continue;
      const described = (el.getAttribute("aria-describedby") || "").split(/\s+/).map((id) => id && document.getElementById(id)?.textContent);
      const texts = [el.placeholder, el.dataset.dateFormat, el.dataset.format, el.getAttribute("aria-placeholder"), el.value, ownLabel(el), ...described, el.title, nearbyText([el], [])];
      const mask = texts.map((t) => t && maskIn(t)).find(Boolean) || null;
      const button = calendarButton(el);
      const picker = PICKER.test(`${classOf(el)} ${classOf(el.parentElement)} ${classOf(el.parentElement?.parentElement)}`) || !!button;
      if (!mask && !picker || el.readOnly && !picker && !el.getAttribute("aria-haspopup")) continue;
      const size = mask?.order.length ?? (/month|monat|mois|\bmes\b|mese/i.test(el.placeholder) ? 2 : 3);
      const name = nameOf([el], controls) || el.name || el.id;
      dates.push({ el, members: [el], mask, picker, kind: size === 3 ? "date" : "month",
        label: clean(name.replace(/\(?\s*(mm|dd|yyyy|tt|jj|aaaa)([\s./-]+(mm|dd|yyyy|tt|jj|jjjj|aaaa)){1,2}\s*\)?/i, " ")) });
    }
    return dates;
  }

  const empty = new WeakMap(); // button -> what it says before a date is chosen

  // Dates that are a button which opens a calendar. others: the fields found before
  function findButtons(controls, taken, others) {
    const dates = [];
    for (const el of document.querySelectorAll("button[aria-haspopup=dialog], button[aria-haspopup=grid]")) {
      if (taken.has(el) || !visible(el) || others.some((d) => calendarButton(d.members[0]) === el)) continue;
      const text = clean(el.textContent);
      if (el.dataset.date === undefined && !/\b(pick|choose|select)\b.*\bdate\b/i.test(text) && !maskIn(text)) continue;
      if (!empty.has(el)) empty.set(el, text);
      dates.push({ el, members: [el], picker: true, kind: "date", label: clean([...el.labels].map(textOnly).join(" ")) || nameOf([el], controls) });
    }
    return dates;
  }

  // ---------- Reading ----------

  // What a box shows. The text above an invisible box counts more than the box, because a page
  // can ignore what was written into the box.
  const display = (el) => el.dataset.automationId?.startsWith("dateSection") &&
    el.closest("[data-automation-id=dateInputWrapper]")?.querySelector(`[data-automation-id=${el.dataset.automationId.replace("-input", "")}-display]`);
  // The number in one part of a date, or null if it is empty.
  function number(el) {
    if (el.tagName === "SELECT") {
      const text = clean(el.selectedOptions[0]?.textContent);
      return el.selectedOptions[0]?.value ? digits(text) ?? MONTHS.get(plain(text)) ?? null : null;
    }
    const over = display(el);
    if (over) return digits(over.textContent);
    if ("value" in el && el.tagName === "INPUT") return digits(el.value);
    return digits(el.getAttribute("aria-valuenow")) ?? digits(el.textContent) ?? MONTHS.get(plain(el.textContent)) ?? null;
  }

  // The date in a field as 2027-02-01, 2027-02 or 2027, or "" if it is empty.
  function read({ parts, el, mask }) {
    if (parts) {
      const found = PARTS.filter((p) => parts[p]).map((p) => number(parts[p]));
      return found.every((n) => n !== null) ? found.map((n) => String(n).padStart(2, "0")).join("-") : "";
    }
    if (el.tagName === "BUTTON") return clean(el.textContent) === empty.get(el) ? "" : clean(el.textContent);
    return maskIn(el.value) && !/\d/.test(el.value) ? "" : readText(el.value, mask);
  }
  const started = ({ parts, ...date }) => parts ? Object.values(parts).some((el) => number(el) !== null) : !!read(date);

  // ---------- Writing ----------

  const key = (el, type, k, code, keyCode) => fire(el, type, KeyboardEvent, { key: k, code, keyCode, which: keyCode });

  // Presses a key that has a name, such as Backspace.
  function named(el, name, code) {
    key(el, "keydown", name, name, code);
    key(el, "keyup", name, name, code);
  }

  // Types one character as the browser would: if the page does not handle the key itself, the
  // character goes into the box.
  function type(el, ch) {
    const code = /\d/.test(ch) ? `Digit${ch}` : "", number = ch.charCodeAt(0), box = el.tagName === "INPUT";
    const before = box ? el.value : el.textContent;
    const go = key(el, "keydown", ch, code, number) && key(el, "keypress", ch, code, number) &&
      fire(el, "beforeinput", InputEvent, { inputType: "insertText", data: ch });
    if (go && el.isConnected && (box ? el.value : el.textContent) === before) {
      if (box) Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, digits(before) === null ? ch : before + ch);
      else el.textContent = digits(before) === null ? ch : before + ch;
      fire(el, "input", InputEvent, { inputType: "insertText", data: ch });
    }
    key(el, "keyup", ch, code, number);
  }

  // Empties a part of a date and types a number in it.
  async function typeNumber(el, value) {
    for (let i = 0; i < 4 && number(el) !== null; i++) {
      named(el, "Backspace", 8);
      if (number(el) !== null && el.tagName === "INPUT" && !display(el)) setValue(el, "");
      await wait(10);
    }
    for (const ch of value) { type(el, ch); await wait(20); }
    if (el.tagName === "INPUT") fire(el, "change");
  }

  // Presses the up or down key until a part of a date shows this number.
  async function pressArrows(el, wanted) {
    for (let i = 0; i < 150 && number(el) !== wanted; i++) {
      const before = number(el);
      const up = before === null || before < wanted;
      named(el, up ? "ArrowUp" : "ArrowDown", up ? 38 : 40);
      await wait(i < 3 ? 40 : 5);
      if (i > 2 && number(el) === before) return;
    }
  }

  // Enters one part of a date, trying each way that a page may expect. Returns whether it stayed.
  async function writePart(el, part, wanted) {
    if (el.tagName === "SELECT") {
      const option = [...el.options].find((o) => o.value && !o.disabled && (digits(clean(o.textContent)) ?? MONTHS.get(plain(o.textContent))) === wanted);
      if (!option) return false;
      focus(el, true);
      option.selected = true;
      fire(el, "input");
      fire(el, "change");
      focus(el, false);
      return true;
    }
    const text = String(wanted).padStart(part === "year" ? 4 : 2, "0");
    const set = () => el.tagName === "INPUT" ? setValue(el, text) : typeNumber(el, String(wanted));
    const ways = el.getAttribute("role") === "spinbutton" ? [() => typeNumber(el, text), set, () => pressArrows(el, wanted)] : [set, () => typeNumber(el, text)];
    for (const way of ways) {
      if (!el.isConnected) return false;
      focus(el, true);
      await way();
      await wait(30);
      focus(el, false); // some pages only look at the value now, and some then take it back
      if (await until(() => number(el) === wanted, 250)) { await wait(60); if (number(el) === wanted) return true; }
    }
    return false;
  }

  // Types a date into Workday's boxes and leaves them only at the end. Workday stores the date as soon as
  // the focus leaves all of its boxes, and reports one that is not complete yet as an error.
  async function typeParts(parts, wanted) {
    const boxes = ["month", "day", "year"].filter((p) => parts[p]);
    if (boxes.length < 2 || !display(parts[boxes[0]])) return;
    for (const part of boxes) {
      if (!parts[part].isConnected) return;
      focus(parts[part], true);
      await typeNumber(parts[part], String(wanted[part]).padStart(part === "year" ? 4 : 2, "0"));
      await wait(30);
    }
    focus(parts[boxes.at(-1)], false);
    await wait(100);
  }

  // Enters a date in one box, in its format. Returns whether it stayed.
  async function writeText({ el, mask }, iso) {
    const text = written(mask, iso);
    const right = () => readText(el.value, mask) === iso;
    focus(el, true);
    setValue(el, text);
    key(el, "keyup", text.at(-1), "", 0); // some only read the box after a key
    await wait(60);
    if (!right()) {
      setValue(el, "");
      for (const ch of text) { type(el, ch); await wait(15); }
    }
    const popup = calendarFor(el);
    if (popup && !el.closest("[role=dialog], dialog")) named(el, "Escape", 27);
    focus(el, false);
    await wait(80);
    if (popup && calendarFor(el)) fire(document.body, "mousedown", MouseEvent); // others close after a click next to them
    return right();
  }

  // ---------- Calendars ----------

  const CELLS = "td, button, a, li, span, div, [role=gridcell], [role=option], [role=button]";
  const CALENDARS = "[role=dialog], [role=grid], table, [class*=calendar i], [class*=picker i], [data-automation-id*=picker i], [data-automation-id*=calendar i]";
  const cellsIn = (root) => [...root.querySelectorAll(CELLS)].filter((c) => {
    const text = clean(c.textContent);
    return text.length < 12 && visible(c) && ![...c.children].some((x) => clean(x.textContent) === text);
  });
  const isDay = (c) => { const n = digits(c.textContent); return n >= 1 && n <= 31; };
  const isMonth = (c) => MONTHS.has(plain(c.textContent));

  // The calendar that is open now: { root, months: whether it only has months }.
  function calendarFor(el, old = []) {
    const linked = el.getAttribute("aria-controls") && document.getElementById(el.getAttribute("aria-controls"));
    const boxes = [linked, ...document.querySelectorAll(CALENDARS)]
      .filter((b) => b && visible(b) && !b.contains(el) && !old.includes(b));
    for (const months of [false, true]) {
      const root = boxes.filter((b) => { const cells = cellsIn(b); return months ? cells.filter(isMonth).length === 12 : cells.filter(isDay).length >= 28; })
        .sort((a, b) => a.contains(b) ? 1 : b.contains(a) ? -1 : 0)[0];
      if (!root) continue;
      let box = root; // with the month and the year above it
      for (let i = 0; i < 5 && box.parentElement && box.parentElement !== document.body && !box.parentElement.contains(el) && !where(box, months); i++) box = box.parentElement;
      if (where(box, months)) return { root: box, months };
    }
    return null;
  }

  // The month and the year that the calendar shows, with the controls to set them, if it has any.
  function where(root, months) {
    const boxes = [...root.querySelectorAll("select, input")].filter(visible);
    const monthBox = boxes.find((b) => b.tagName === "SELECT" && [...b.options].filter((o) => MONTHS.has(plain(o.textContent))).length > 1);
    const yearBox = boxes.find((b) => digits(b.tagName === "SELECT" ? b.selectedOptions[0]?.textContent : b.value) > 1899);
    const cells = new Set(cellsIn(root).filter((c) => isDay(c) || months && isMonth(c)));
    const text = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const holder = node.parentElement;
      if (!cells.has(holder) && !holder.closest("select, option, [role=gridcell], td") && (visible(holder) || holder.closest("[aria-live]"))) text.push(node.textContent);
    }
    const found = wordsOf(text.join(" "));
    const year = yearBox ? digits(yearBox.tagName === "SELECT" ? yearBox.selectedOptions[0].textContent : yearBox.value) : Number(found.find((w) => /^(19|20|21)\d\d$/.test(w))) || null;
    const month = monthBox ? MONTHS.get(plain(monthBox.selectedOptions[0]?.textContent)) : found.map((w) => MONTHS.get(w)).find(Boolean) ||
      Number(/(?<!\d)(\d{1,2})\s*月/.exec(text.join(" "))?.[1]) || null;
    return year && (month || months) ? { year, month: month || 1, monthBox, yearBox } : null;
  }

  // The button that turns the calendar one month or year on or back. It can be next to the calendar.
  function arrow(root, forward, year, el) {
    for (let box = root, i = 0; box && i < 4 && box !== document.body && !box.contains(el); box = box.parentElement, i++) {
      const found = arrowIn(box, forward, year);
      if (found) return found;
    }
    return null;
  }

  // The same, for a button inside this box.
  function arrowIn(root, forward, year) {
    const word = forward ? /next|forward|right|nächst|suivant|siguiente|successiv|prossim|próxim|volgend|następn|[›»→]|^>+$/i : /prev|back|left|vorher|zurück|précéd|anterior|precedent|vorig|poprzed|[‹«←]|^<+$/i;
    const found = [...root.querySelectorAll("button, a, [role=button], th, span, div, i, svg")].filter((b) => visible(b) && !isDay(b) && clean(b.textContent).length < 25 &&
      word.test([b.getAttribute("aria-label"), b.getAttribute("title"), classOf(b), b.dataset?.action, clean(b.textContent)].join(" ")) && !/disabled/i.test(classOf(b)) && !b.disabled);
    const ofYear = (b) => /year|jahr|année|año|anno|ano\b|super|double|[«»]|<<|>>/i.test([b.getAttribute("aria-label"), b.getAttribute("title"), classOf(b), clean(b.textContent)].join(" "));
    const right = found.filter((b) => ofYear(b) === year);
    return right.find((b) => b.matches("button, a, th, [role=button]")) || right[0] || null;
  }

  // Chooses a date by clicking in the calendar. opener: the button that opens it.
  async function pickInCalendar({ el, members }, iso, opener) {
    const target = split(iso);
    const start = el || members[0];
    // A calendar that is still open or closing belongs to another field, unless no other one opens.
    await until(() => !calendarFor(start), 600);
    let old = calendarFor(start) ? [...document.querySelectorAll(CALENDARS)].filter(visible) : [];
    let open = null;
    for (const button of [opener, el, calendarButton(start)].filter(Boolean)) {
      focus(button, true);
      press(button);
      open = await until(() => calendarFor(start, old), 1500);
      if (open) { await wait(150); break; } // some build it again right after opening
    }
    if (!open) { old = []; open = calendarFor(start); }
    if (!open) return false;
    for (let i = 0; i < 400; i++) {
      open = await until(() => calendarFor(start, old), 500);
      const now = open && where(open.root, open.months);
      if (!now) return false;
      const years = target.year - now.year;
      const distance = open.months ? years * 12 : years * 12 + target.month - now.month;
      if (!distance) break;
      const seen = JSON.stringify([now.year, now.month]);
      const setBox = (box, wanted) => {
        if (box.tagName !== "SELECT") { setValue(box, String(wanted)); return named(box, "Enter", 13); }
        const option = [...box.options].find((o) => (digits(o.textContent) ?? MONTHS.get(plain(o.textContent))) === wanted);
        if (option) { option.selected = true; fire(box, "change"); }
      };
      if (years && now.yearBox) setBox(now.yearBox, target.year);
      else if (!years && now.monthBox) setBox(now.monthBox, target.month);
      else {
        const button = (Math.abs(distance) >= 12 || open.months) && arrow(open.root, distance > 0, true, start) || (open.months || Math.abs(distance) > 240 ? null : arrow(open.root, distance > 0, false, start)) ||
          open.months && arrow(open.root, distance > 0, false, start);
        if (!button) return false;
        press(button);
      }
      const moved = await until(() => { const c = calendarFor(start, old); const w = c && where(c.root, c.months); return w && JSON.stringify([w.year, w.month]) !== seen; }, 1000);
      if (!moved) return false;
    }
    if (!open.months && !target.day) return false;
    const other = (c) => { // a day of the month before or after
      for (let x = c, i = 0; x && x !== open.root && i < 3; x = x.parentElement, i++) {
        if (x.getAttribute("aria-disabled") === "true" || x.disabled || /outside|other-?month|adjacent|disabled|prev-?month|next-?month|(^|[\s_-])(old|new|muted)([\s_-]|$)/i.test(classOf(x))) return true;
      }
      return false;
    };
    const cells = cellsIn(open.root).filter((c) => open.months ? MONTHS.get(plain(c.textContent)) === target.month : digits(c.textContent) === target.day).filter((c) => !other(c));
    const cell = target.day > 15 && !open.months ? cells.at(-1) : cells[0];
    if (!cell) return false;
    press(cell);
    await wait(150);
    const left = calendarFor(start, old);
    const done = left && [...left.root.querySelectorAll("button")].find((b) => visible(b) && /^(ok|done|apply|set|select|fertig|aceptar|valider)$/i.test(clean(b.textContent)));
    if (done) press(done);
    await wait(100);
    return true;
  }

  // ---------- The way in ----------

  // Enters a date in a field that find() found. Returns what went wrong, or "".
  async function enter(date, iso) {
    const wanted = split(iso);
    const size = date.kind === "date" ? 3 : date.kind === "month" ? 2 : 1;
    if (iso.split("-").length < size) {
      // Boxes for each part get what is known. The user adds the rest.
      if (date.parts) for (const part of PARTS.filter((p) => date.parts[p] && wanted[p])) await writePart(date.parts[part], part, wanted[part]);
      return `Your resume only says ${iso}. Please complete the date`;
    }
    if (date.parts) {
      await typeParts(date.parts, wanted);
      if (read(date) === iso) return "";
      let kept = true;
      for (const part of ["month", "day", "year"].filter((p) => date.parts[p])) kept = await writePart(date.parts[part], part, wanted[part]) && kept;
      await wait(60);
      const right = () => read(date) === iso;
      if (kept && right()) return "";
      const button = date.members[0].tagName !== "SELECT" && calendarButton(date.members[0]);
      if (button && size > 1) await pickInCalendar(date, iso, button);
      return right() ? "" : "The page changed or refused the date";
    }
    const { el } = date;
    const right = () => says(el.tagName === "BUTTON" ? el.textContent : el.value, iso);
    if (date.mask && !el.readOnly && await writeText(date, iso)) return "";
    if (date.picker && await pickInCalendar(date, iso) && right()) return "";
    if (el.tagName === "BUTTON" || el.readOnly) return "The date could not be chosen in the page's calendar";
    if (date.mask) return "The page changed or refused the date";
    // The page does not say what comes first, so its language has to, if that is clear.
    const lang = document.documentElement.lang;
    if (!/[-_]/.test(lang) && (!lang || /^en/i.test(lang)) && wanted.day <= 12 && wanted.day !== wanted.month) return "The page does not say whether the day or the month comes first";
    const pieces = new Intl.DateTimeFormat(lang.replace("_", "-") || "en-US", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" }).formatToParts();
    const order = pieces.filter((p) => PARTS.includes(p.type)).map((p) => p.type);
    const separators = pieces.slice(1).filter((p) => p.type === "literal").map((p) => p.value).slice(0, 2);
    const mask = { order, tokens: order.map((p) => p === "year" ? "yyyy" : p === "month" ? "mm" : "dd"), separators };
    return await writeText({ el, mask }, iso) ? "" : "The page changed or refused the date";
  }

  return { find, read, started, enter };
})();

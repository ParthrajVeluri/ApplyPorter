// Finds and fills in date fields of any kind: split into boxes or dropdowns, one box with a format
// such as MM/DD/YYYY, boxes that only react to keys (Workday), and calendars to click in.
// Python gives dates as 2027-02-01, 2027-02 or 2027. This file only finds out how the page wants
// them, and afterwards checks what the page shows. If it cannot tell day from month, it says so.
const dates = (() => {
  const PARTS = ["year", "month", "day"];
  const plain = (text) => clean(text).toLowerCase().replace(/\.$/, "");

  // Name of a month -> its number.
  const monthName = (number, month) => new Intl.DateTimeFormat("en", { month, timeZone: "UTC" }).format(Date.UTC(2024, number - 1, 1));
  const MONTHS = new Map([["sept", 9]]);
  for (let i = 1; i <= 12; i++) for (const length of ["long", "short"]) MONTHS.set(plain(monthName(i, length)), i);
  const wordsOf = (text) => clean(text).toLowerCase().match(/\p{L}+|\d+/gu) || [];

  const digits = (text) => /^\s*\d{1,4}\s*$/.test(text || "") ? Number(text) : null;
  const numberIn = (text) => digits(text) ?? MONTHS.get(plain(text)) ?? null; // also of a month's name
  const joined = (numbers) => numbers.map((n) => String(n).padStart(2, "0")).join("-");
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

  const TOKENS = { year: "(yyyy|yy)", month: "(m{1,4})", day: "(dd?)" };
  const ORDERS = ["day month year", "month day year", "year month day", "month year", "year month"].map((order) => order.split(" "));
  const [DMY, MDY, YMD, MY, YM] = ORDERS;
  const MASKS = ORDERS.map((order) => new RegExp(`(?<![\\p{L}\\p{N}])${order.map((part) => TOKENS[part]).join("([\\s./,\\-]{0,2})")}(?![\\p{L}\\p{N}])`, "iu"));

  // { order, tokens, separators } from a text such as "MM/DD/YYYY" or an example such as "31.12.2024".
  function maskIn(text) {
    text = clean(text);
    if (!text || /\bhh?\s*[:.]\s*mm/i.test(text)) return null; // the time is not known
    for (const [at, pattern] of MASKS.entries()) {
      const found = pattern.exec(text)?.slice(1); // a token, a separator, a token ...
      if (found) return { order: ORDERS[at], tokens: found.filter((_, i) => i % 2 === 0), separators: found.filter((_, i) => i % 2) };
    }
    const sample = /(?<![\d./-])(\d{1,4})([./-])(\d{1,4})(?:\2(\d{4}))?(?![\d./-])/.exec(text) || /(?<!\d)(\d{4})-(\d\d)-(\d\d)(?!\d)/.exec(text);
    if (!sample) return null;
    const [, a, separator, b, c] = sample;
    const iso = !c && /(?<!\d)(\d{4})([./-])(\d\d)\2(\d\d)(?!\d)/.exec(text);
    if (iso) return { order: YMD, tokens: ["yyyy", "mm", "dd"], separators: [iso[2], iso[2]] };
    // A number above 12 is not a month. If none is, the order is not known.
    const order = c ? (+a > 12 && +b <= 12 ? DMY : +b > 12 && +a <= 12 ? MDY : null)
      : b.length === 4 && +a <= 12 && +b > 1900 ? MY : a.length === 4 && +b <= 12 && +a > 1900 ? YM : null;
    const tokens = order?.map((part, i) => part === "year" ? "yyyy" : part[0].repeat([a, b][i].length));
    return order && { order, tokens, separators: order.slice(1).map(() => separator) };
  }

  // A date in the format that a box wants.
  function written({ order, tokens, separators }, iso) {
    const date = split(iso);
    return order.map((part, i) => {
      const size = tokens[i].length;
      const text = part === "month" && size > 2 ? monthName(date.month, size === 3 ? "short" : "long")
        : part === "year" ? String(date.year).slice(-size) : String(date[part]).padStart(size, "0");
      return (separators[i - 1] ?? "") + text;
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
    const date = Object.fromEntries(mask.order.map((p, i) => [p, numberIn(parts[i])]));
    if (date.year !== null && date.year < 100) date.year += 2000;
    return mask.order.every((p) => date[p]) ? joined(PARTS.filter((p) => date[p]).map((p) => date[p])) : clean(text);
  }

  const PICKER = /date-?_?picker|datepicker|flatpickr|date-?input|calendar/i;
  const CALENDAR_BUTTON = /calendar|choose date|pick a date|select date|open date/i;
  const classOf = (el) => String(el?.getAttribute?.("class") || "");
  const describe = (el, ...more) => [el.getAttribute("aria-label"), el.getAttribute("title"), classOf(el), ...more].join(" ");
  // The button next to a box that opens a calendar, or null.
  function calendarButton(el) {
    for (let box = el.parentElement, i = 0; box && i < 4; box = box.parentElement, i++) {
      if (box.querySelectorAll("input:not([type=hidden]), select, textarea").length > 3) return null;
      const found = [...box.querySelectorAll("button, [role=button], a, [class*=calendar i]")].find((b) => b !== el && visible(b) && !b.contains(el) &&
        (b.dataset.automationId === "dateIcon" || CALENDAR_BUTTON.test(describe(b, classOf(b.querySelector("svg"))))));
      if (found) return found;
    }
    return null;
  }

  // ---------- Finding date fields ----------

  const NAMES = { month: /^(mm?|month)$/i, day: /^(dd?|day)$/i, year: /^(yyyy|year)$/i };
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
    const texts = textsOf(choices(el.options));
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
  const ANNOUNCED = /(^|\s)((mm|dd|\d{1,2})[\s./-]*)*(yyyy|\d{4})$/i;
  const GROUPS = "fieldset, [role=group], [role=radiogroup]";
  // The question that a date field asks.
  function nameOf(members, controls) {
    const everything = (box) => [...box.querySelectorAll(controls)].filter((c) => visible(c) && !members.includes(c) && !members.some((m) => m.contains(c)));
    for (let box = members[0].closest(GROUPS); box; box = box.parentElement?.closest(GROUPS)) {
      if (!members.every((m) => box.contains(m))) continue;
      if (everything(box).length) break;
      const legend = box.querySelector("legend");
      const names = [legend && textOnly(legend), ...textsOf(elementsOf(box.getAttribute("aria-labelledby"))), box.getAttribute("aria-label")];
      const name = names.map((n) => clean(n)).find((n) => n && (!ANNOUNCED.test(n) || n === clean(legend?.textContent)));
      if (name) return name;
    }
    if (members.length === 1 && !partOf(members[0])) return ownLabel(members[0]) || nearbyText(members, []);
    const near = nearbyText(members, members.flatMap((m) => textsOf(m.options || [])));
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
      const described = textsOf(elementsOf(el.getAttribute("aria-describedby")));
      const texts = [el.placeholder, el.dataset.dateFormat, el.dataset.format, el.getAttribute("aria-placeholder"), el.value, ownLabel(el), ...described, el.title, nearbyText([el], [])];
      const mask = texts.map((t) => t && maskIn(t)).find(Boolean) || null;
      const button = calendarButton(el);
      const picker = PICKER.test(`${classOf(el)} ${classOf(el.parentElement)} ${classOf(el.parentElement?.parentElement)}`) || !!button;
      if (!mask && !picker || el.readOnly && !picker && !el.getAttribute("aria-haspopup")) continue;
      const size = mask?.order.length ?? (/month/i.test(el.placeholder) ? 2 : 3);
      const name = nameOf([el], controls) || el.name || el.id;
      dates.push({ el, members: [el], mask, picker, kind: size === 3 ? "date" : "month",
        label: clean(name.replace(/\(?\s*(mm|dd|yyyy)([\s./-]+(mm|dd|yyyy)){1,2}\s*\)?/i, " ")) });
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
    if (el.tagName === "SELECT") return el.value ? numberIn(el.selectedOptions[0].textContent) : null;
    const over = display(el);
    if (over) return digits(over.textContent);
    if ("value" in el && el.tagName === "INPUT") return digits(el.value);
    return digits(el.getAttribute("aria-valuenow")) ?? numberIn(el.textContent);
  }

  // The date in a field as 2027-02-01, 2027-02 or 2027, or "" if it is empty.
  function read({ parts, el, mask }) {
    if (parts) {
      const found = PARTS.filter((p) => parts[p]).map((p) => number(parts[p]));
      return found.includes(null) ? "" : joined(found);
    }
    if (el.tagName === "BUTTON") return clean(el.textContent) === empty.get(el) ? "" : clean(el.textContent);
    return maskIn(el.value) && !/\d/.test(el.value) ? "" : readText(el.value, mask);
  }
  const started = ({ parts, ...date }) => parts ? Object.values(parts).some((el) => number(el) !== null) : !!read(date);

  // ---------- Writing ----------

  // Types one character as the browser would: if the page does not handle the key itself, the
  // character goes into the box.
  function type(el, ch) {
    const code = /\d/.test(ch) ? `Digit${ch}` : "", number = ch.charCodeAt(0), box = el.tagName === "INPUT";
    const before = box ? el.value : el.textContent;
    const go = fireKey(el, "keydown", ch, code, number) && fireKey(el, "keypress", ch, code, number) &&
      fire(el, "beforeinput", InputEvent, { inputType: "insertText", data: ch });
    if (go && el.isConnected && (box ? el.value : el.textContent) === before) {
      if (box) Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, digits(before) === null ? ch : before + ch);
      else el.textContent = digits(before) === null ? ch : before + ch;
      fire(el, "input", InputEvent, { inputType: "insertText", data: ch });
    }
    fireKey(el, "keyup", ch, code, number);
  }

  // Empties a part of a date and types a number in it.
  async function typeNumber(el, value) {
    for (let i = 0; i < 4 && number(el) !== null; i++) {
      pressKey(el, "Backspace", 8);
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
      pressKey(el, up ? "ArrowUp" : "ArrowDown", up ? 38 : 40);
      await wait(i < 3 ? 40 : 5);
      if (i > 2 && number(el) === before) return;
    }
  }

  // Enters one part of a date, trying each way that a page may expect. Returns whether it stayed.
  async function writePart(el, part, wanted) {
    if (el.tagName === "SELECT") {
      const option = choices(el.options).find((o) => numberIn(o.textContent) === wanted);
      if (option) select(el, [option]);
      return !!option;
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
    fireKey(el, "keyup", text.at(-1), "", 0); // some only read the box after a key
    await wait(60);
    if (!right()) {
      setValue(el, "");
      for (const ch of text) { type(el, ch); await wait(15); }
    }
    const popup = calendarFor(el);
    if (popup && !el.closest("[role=dialog], dialog")) pressKey(el, "Escape", 27);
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
    const boxes = [...elementsOf(el.getAttribute("aria-controls")), ...document.querySelectorAll(CALENDARS)]
      .filter((b) => visible(b) && !b.contains(el) && !old.includes(b));
    for (const months of [false, true]) {
      const root = boxes.filter((b) => months ? cellsIn(b).filter(isMonth).length === 12 : cellsIn(b).filter(isDay).length >= 28)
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
    const chosen = (b) => b.tagName === "SELECT" ? b.selectedOptions[0]?.textContent : b.value;
    const yearBox = boxes.find((b) => digits(chosen(b)) > 1899);
    const cells = new Set(cellsIn(root).filter((c) => isDay(c) || months && isMonth(c)));
    const text = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const holder = node.parentElement;
      if (!cells.has(holder) && !holder.closest("select, option, [role=gridcell], td") && (visible(holder) || holder.closest("[aria-live]"))) text.push(node.textContent);
    }
    const found = wordsOf(text.join(" "));
    const year = yearBox ? digits(chosen(yearBox)) : Number(found.find((w) => /^(19|20|21)\d\d$/.test(w))) || null;
    const month = monthBox ? MONTHS.get(plain(chosen(monthBox))) : found.map((w) => MONTHS.get(w)).find(Boolean) || null;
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
    const word = forward ? /next|forward|right|[›»→]|^>+$/i : /prev|back|left|[‹«←]|^<+$/i;
    const found = [...root.querySelectorAll("button, a, [role=button], th, span, div, i, svg")].filter((b) => visible(b) && !isDay(b) && clean(b.textContent).length < 25 &&
      word.test(describe(b, b.dataset?.action, clean(b.textContent))) && !/disabled/i.test(classOf(b)) && !b.disabled);
    const ofYear = (b) => /year|super|double|[«»]|<<|>>/i.test(describe(b, clean(b.textContent)));
    const right = found.filter((b) => ofYear(b) === year);
    return right.find((b) => b.matches("button, a, th, [role=button]")) || right[0] || null;
  }

  // Sets the year or the month in a box of the calendar.
  function setBox(box, wanted) {
    if (box.tagName !== "SELECT") { setValue(box, String(wanted)); return pressKey(box, "Enter", 13); }
    const option = [...box.options].find((o) => numberIn(o.textContent) === wanted);
    if (option) { option.selected = true; fire(box, "change"); }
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
      if (years && now.yearBox) setBox(now.yearBox, target.year);
      else if (!years && now.monthBox) setBox(now.monthBox, target.month);
      else {
        const turn = (byYear) => arrow(open.root, distance > 0, byYear, start);
        const far = Math.abs(distance);
        const button = (open.months || far >= 12) && turn(true) || (open.months || far <= 240) && turn(false);
        if (!button) return false;
        press(button);
      }
      const moved = () => {
        const shows = calendarFor(start, old);
        const then = shows && where(shows.root, shows.months);
        return then && (then.year !== now.year || then.month !== now.month);
      };
      if (!await until(moved, 1000)) return false;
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
    // The page does not say what comes first, so its kind of English has to, such as en-GB.
    const lang = document.documentElement.lang.replace("_", "-");
    const clear = /^en-[a-z]{2}$/i.test(lang);
    if (!clear && wanted.day <= 12 && wanted.day !== wanted.month) return "The page does not say whether the day or the month comes first";
    const pieces = new Intl.DateTimeFormat(clear ? lang : "en-US", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" }).formatToParts();
    const order = pieces.filter((p) => PARTS.includes(p.type)).map((p) => p.type);
    const separators = pieces.slice(1).filter((p) => p.type === "literal").map((p) => p.value).slice(0, 2);
    const mask = { order, tokens: order.map((p) => p === "year" ? "yyyy" : p === "month" ? "mm" : "dd"), separators };
    return await writeText({ el, mask }, iso) ? "" : "The page changed or refused the date";
  }

  return { find, read, started, enter };
})();

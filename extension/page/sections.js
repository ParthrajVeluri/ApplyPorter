// Adds blocks to lists, such as one for each job. Many forms show the fields of a job or a school
// only after a click on "Add".

const sections = new Map(); // id -> { label, box, heading, button }: lists to which blocks can be added
const blocks = []; // { section, row, box }: the blocks for one job, school and so on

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

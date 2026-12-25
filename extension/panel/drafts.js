// Drafts of answers to open questions. A draft goes into the form as it was written. The panel
// shows which sentences may be made up, and the user decides what to do about them.
// Drafts that the user reviewed are kept in drafts.json, so that the same question on another
// form gets the user's own text again.
import { askServer, context } from "./answers.js";
import { separateUse } from "./costs.js";
import { $, buttons, element, notice } from "./dom.js";
import { addPrivateBox } from "./fact-list.js";
import { changeFacts, isText, sameText } from "./facts.js";
import { showLearned } from "./learning.js";
import { page } from "./page.js";
import { countResults, dropItem, show } from "./results.js";
import { server } from "./server.js";
import { disk, toText } from "./storage.js";

const DRAFTS = "drafts.json";
export let savedDrafts = []; // { question, text, updated }
const shown = new Map(); // field id -> { field, text, sentences, open (doubtful sentences) }

// Reads drafts.json of the folder, and adds the drafts that were reviewed before it was opened.
export async function loadDrafts() {
  const mine = savedDrafts;
  const text = disk.folder ? await (await disk.read(DRAFTS))?.text() : (await chrome.storage.session.get("drafts")).drafts;
  let list = [];
  try { list = JSON.parse(text ?? "[]"); } catch {
    await disk.write(`drafts.damaged-${Date.now()}.json`, text);
    notice("drafts.json could not be read, so it was set aside under another name.");
  }
  savedDrafts = (Array.isArray(list) ? list : []).filter((d) => isText(d?.question) && isText(d?.text));
  for (const draft of mine) if (!savedDrafts.some((d) => sameText(d.question, draft.question))) savedDrafts.push(draft);
  if (savedDrafts.length > list.length) await writeDrafts();
}

// Saves the reviewed drafts.
async function writeDrafts() {
  const text = toText(savedDrafts);
  if (disk.folder) await disk.write(DRAFTS, text);
  else await chrome.storage.session.set({ drafts: text });
}

// Keeps a text for other applications, unless it is about this company or job.
async function keepDraft({ label: question }, text) {
  if (!text.trim() || savedDrafts.some((d) => sameText(d.question, question) && d.text === text)) return;
  const { general } = await server("/general", { profile: context.profile, question, text, posting: context.posting }, { quiet: true });
  if (!general) return;
  savedDrafts = [...savedDrafts.filter((d) => !sameText(d.question, question)), { question, text, updated: new Date().toISOString() }];
  await writeDrafts();
}

// How the page should mark the field.
const stateOf = (draft) => draft.open.length ? "warned" : "draft";

// Enters a draft that the server wrote, and shows it for review.
export async function enterDraft(field, answer) {
  const [text] = answer.values;
  const draft = { field, text, reason: answer.reason, sentences: answer.sentences, open: answer.sentences.filter((s) => s.warning) };
  const problem = await page(field.frameId, "draft", field.inPage, text, stateOf(draft));
  if (problem) return show("blank", field, "", [problem, `Draft: ${text}`]);
  shown.set(field.id, draft);
  showDraft(draft);
}

// Shows a draft in the panel, or shows it again after a change.
function showDraft(draft) {
  const { field, text, sentences, open } = draft;
  const old = document.querySelector(`#draft li[data-field="${field.id}"]`);
  const item = show("draft", field, "", [draft.reason].filter(Boolean), {
    "Mark reviewed": () => page(field.frameId, "reviewed", field.inPage),
    Clear: () => page(field.frameId, "clear", field.inPage),
  });
  item.classList.toggle("warned", open.length > 0);

  // The text as it is in the form, with the doubtful sentences marked.
  const body = element("div", "", "answer");
  let rest = text;
  for (const sentence of open) {
    const at = rest.indexOf(sentence.text.trim());
    if (at < 0) continue;
    body.append(rest.slice(0, at), element("mark", sentence.text.trim()));
    rest = rest.slice(at + sentence.text.trim().length);
  }
  body.append(rest);
  const parts = [body];
  for (const sentence of open) {
    const box = element("div", `${sentence.warning}. `, "warning");
    box.append(buttons({ "It’s true": async () => {
      draft.open = draft.open.filter((s) => s !== sentence);
      await page(field.frameId, "markDraft", field.inPage, stateOf(draft));
      showDraft(draft);
      offerFact(field, sentence.text.trim());
    } }));
    parts.push(box);
  }
  const based = sentences.filter((s) => s.sources.length && text.includes(s.text.trim()));
  if (based.length) {
    const details = element("details", "");
    const list = element("ul", "");
    for (const s of based) list.append(element("li", `“${s.text.trim()}” ← ${s.sources.join(" | ")}`));
    details.append(element("summary", "What each sentence is based on"), list);
    parts.push(details);
  }
  item.firstElementChild.after(...parts);
  if (old) old.replaceWith(item); // stays where it was
  countResults();
  showWarnings();
}

// Shows how many sentences still need a check.
function showWarnings() {
  const count = [...shown.values()].reduce((sum, d) => sum + d.open.length, 0);
  $("warnings").hidden = !count;
  $("warnings").textContent = count === 1 ? "1 sentence in your drafts may be made up. Check it before you go on."
    : `${count} sentences in your drafts may be made up. Check them before you go on.`;
}

// Starts again with no drafts, for the next page.
export function forgetDrafts() {
  shown.clear();
  showWarnings();
}

// The user changed the text in the form: a doubtful sentence that is gone needs no warning.
export function draftEdited(id, text) {
  const draft = shown.get(id);
  if (!draft) return;
  draft.text = text;
  draft.open = draft.open.filter((s) => text.includes(s.text.trim()));
  if (!draft.open.length) {
    if (draft.done) keepDraft(draft.field, text).catch(() => {});
    else page(draft.field.frameId, "reviewed", draft.field.inPage).catch(() => {});
    return;
  }
  page(draft.field.frameId, "markDraft", draft.field.inPage, stateOf(draft)).catch(() => {});
  showDraft(draft);
}

// The user is done with a draft, by "Mark reviewed", by clearing it, or by editing what was doubtful.
export function draftReviewed(id, text) {
  dropItem("draft", id);
  const draft = shown.get(id);
  if (!draft) return;
  const doubtful = draft.open.length > 0;
  Object.assign(draft, { done: true, open: [], text });
  showWarnings();
  if (!doubtful) keepDraft(draft.field, text).catch(() => {}); // a doubtful text is not used again
}

// A claim that the user confirmed can become a fact, so that it is not doubted again.
function offerFact(field, sentence) {
  const topic = `About me: ${sentence.split(/\s+/).slice(0, 6).join(" ").replace(/[.,;:]+$/, "")}…`;
  const seen = { id: `true ${crypto.randomUUID()}`, label: field.label };
  let box = null;
  const item = showLearned(seen, `“${sentence}” Save this as a fact, so that it is not marked again?`, {
    Save: async () => {
      const { topics } = await server("/classify", { topics: { x: sentence } }, { quiet: true });
      const { kind, maybe_private } = topics.x;
      await changeFacts((facts) => [...facts, { id: crypto.randomUUID(), topic, value: sentence, source: "typed", updated: new Date().toISOString(),
        kind, maybe_private, private: box.checked || !!kind || maybe_private }]);
    },
    "Don't save": () => {} });
  box = addPrivateBox(item);
}

// One draft that did not fit in the limit of the page. It gets a limit of its own.
export async function draftThis(field) {
  const [answer] = await askServer("/draft", [field], separateUse());
  if (answer.status === "blank") throw new Error(answer.reason);
  dropItem("blank", field.id);
  await enterDraft(field, answer);
}

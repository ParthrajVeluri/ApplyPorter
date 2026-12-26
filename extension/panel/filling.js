// Fills in the page, step by step, after a click on "Fill this form". It never submits.
// Python decides every answer; this file only asks for them and enters them.
import { askServer, context } from "./answers.js";
import { startCounting } from "./costs.js";
import { $ } from "./dom.js";
import { draftThis, enterDraft, forgetDrafts, savedDrafts } from "./drafts.js";
import { classifyFacts, noteUse } from "./facts.js";
import { offerAccess, savedJob } from "./job.js";
import { sorted, usedFacts } from "./learning.js";
import { openPage, page, scan } from "./page.js";
import { clearResults, dropItem, show } from "./results.js";
import { cancelRequest, server, serverInfo } from "./server.js";
import { refresh } from "./profile.js";
import { profile } from "./storage.js";
import { noteJob, offerToAdd } from "./submitted.js";
import { documentsHere } from "./tailor.js";

let stopped = false;
let tailored = null; // documents that were made for this job, or null
let watched = []; // frames of the page where the user clicked Fill

const progress = (text) => { $("progress").textContent = text; };

// ---------- The buttons ----------

// Fills in the page. Runs only when the user clicks the button.
export async function fill() {
  stopped = false;
  busy(true);
  try { await fillForm(); } catch (err) {
    progress(stopped ? "Stopped. The AI may still be finishing its last answer." : "");
    throw err;
  } finally { busy(false); }
}

// Shows the progress bar in place of the Fill button, or the other way round.
function busy(on) {
  $("fill").hidden = $("fill").disabled = on;
  $("working").hidden = $("stop").hidden = !on;
}

// Ends filling in after the answer that is being entered.
export function stop() {
  stopped = true;
  progress("Stopping…");
  cancelRequest();
}

// Starts or stops noticing what the user fills in.
export async function watchPage(on) {
  for (const frameId of watched) await page(frameId, "watch", on).catch(() => {});
}

// ---------- One page, from start to end ----------

// All steps for one page. work: { frames, most (questions and drafts at a time), done (ids of fields),
// usedIds (of facts), drafts (fields that still need one) }
async function fillForm() {
  clearResults();
  $("allow").hidden = true;
  $("step").textContent = "";
  forgetDrafts();
  usedFacts.clear();
  sorted.clear();
  progress("Looking at the form…");
  await refresh().catch(() => {}); // without access to the folder, what the panel knows still works

  const frames = await openPage();
  await page(0, "ready", frames.length === 1); // a form in a frame loads by itself
  const step = (await Promise.all(frames.map((f) => page(f, "step").catch(() => null)))).find(Boolean);
  if (step) $("step").textContent = `Step ${step.now} of ${step.total}`;
  await startCounting(await page(0, "address"), step);
  await noteJob();
  tailored = await documentsHere();
  const most = await collectContext();
  const fields = await scan(frames);
  if (fields.length < 3) await offerAccess(() => $("fill").click());
  if (!fields.length) throw new Error("No form fields found on this page.");
  $("results").hidden = false;
  watched = frames;
  if ($("learn").checked) await watchPage(true);

  const work = { frames, most, done: new Set(), usedIds: new Set(), drafts: [] };
  await attachResume(work, fields);
  await fillSections(work);
  await answerFields(work);
  await dropGoneFields(work);
  await writeDrafts(work);

  const more = step && step.now < step.total;
  progress(stopped ? "Stopped." : more
    ? `Done with step ${step.now} of ${step.total}. Review it, go to the next page yourself, and click “Fill this form” there.`
    : "Done. Review the form, then submit it yourself.");
  offerToAdd();
  $("progress").scrollIntoView(); // the summary comes right after it
  await noteUse(work.usedIds).catch(() => {}); // the folder may be out of reach
}

// Puts together what the server needs for every question of this page. Returns how many questions
// and drafts it takes at a time.
async function collectContext() {
  context.posting = (await savedJob())?.text || await page(0, "posting");
  const { questions, drafts } = await serverInfo();
  await classifyFacts();
  context.profile = { resume: profile.resume, facts: profile.facts.filter((f) => f.topic && f.value),
    drafts: savedDrafts, letter: tailored?.letterText || "", decline: $("decline").checked };
  return { questions, drafts };
}

// The resume goes first, because some sites read it and fill in fields themselves.
async function attachResume(work, fields) {
  const replaced = (f) => tailored && f.value === profile.file?.name; // attached before it was tailored
  const files = fields.filter((f) => f.kind === "file" && (!f.value || replaced(f)));
  if (!files.length || stopped) return;
  progress("Attaching your resume…");
  await answerBatch(work, files);
}

// Answers what is still open. Answers can make new questions appear, so it looks again a few times.
async function answerFields(work) {
  for (let round = 0; round < 3 && !stopped; round++) {
    const open = [];
    for (const field of (await scan(work.frames, work.done)).filter((f) => !work.done.has(f.id))) {
      if (field.value) {
        work.done.add(field.id);
        show("kept", field, field.value);
      } else open.push(field);
    }
    if (!open.length) return;
    for (let i = 0; i < open.length && !stopped; i += work.most.questions) {
      progress(`Answering questions ${i + 1} to ${Math.min(i + work.most.questions, open.length)} of ${open.length}…`);
      await answerBatch(work, open.slice(i, i + work.most.questions));
    }
  }
}

// Asks for the answers to these fields and enters them. Drafts that are not written yet come later.
async function answerBatch(work, batch) {
  const answers = await askServer("/answers", batch);
  for (const [i, { category, country }] of answers.entries()) sorted.set(batch[i].id, { category, country });
  for (const [i, answer] of answers.entries()) {
    if (stopped) return;
    for (const id of answer.used) work.usedIds.add(id);
    work.done.add(batch[i].id);
    if (answer.status === "draft" && !answer.values.length) work.drafts.push(batch[i]);
    else await useAnswer(batch[i], answer);
  }
}

// Fields that went away, such as the end date of a current job, are not the user's to fill in.
async function dropGoneFields({ frames, done }) {
  const here = new Set((await scan(frames, done, false)).map((f) => f.id));
  for (const item of document.querySelectorAll("#blank li[data-field]")) {
    const id = item.dataset.field;
    if (/:\d+$/.test(id) && !here.has(id) && !item.dataset.checked) dropItem("blank", id);
  }
}

// Asks for the drafts that did not come with the answers.
async function writeDrafts({ drafts, most }) {
  for (let i = 0; i < drafts.length; i += most.drafts) {
    const group = drafts.slice(i, i + most.drafts);
    if (stopped) {
      for (const field of group) show("blank", field, "", ["Stopped before this was drafted"]);
      continue;
    }
    progress(`Drafting answers ${i + 1} to ${i + group.length} of ${drafts.length}…`);
    const answers = await askServer("/draft", group);
    for (const [n, answer] of answers.entries()) await useAnswer(group[n], answer);
  }
}

// ---------- Entering one answer ----------

// Enters what the server decided for a field, and shows the result.
async function useAnswer(field, answer) {
  if (answer.status === "draft") return enterDraft(field, answer);
  if (answer.status === "blank") return showBlank(field, answer);
  if (answer.status === "attach") return attach(field, answer.values[0] === "letter");
  const { values, sources } = answer;
  if (field.kind === "search") return searchForAll(field, values, sources);
  const problem = await page(field.frameId, "fill", field.inPage, values);
  if (problem) return show("blank", field, "", [problem, `Suggested: ${values.join(", ")}`]);
  show("filled", field, values.join(", "), sources);
  if (answer.fact) usedFacts.set(field.id, answer.fact);
}

// Shows a field that is left for the user, with the reason.
function showBlank(field, answer) {
  if (!answer.reason) return; // nothing for the user to do
  show("blank", field, "", [answer.reason], answer.may_draft ? { "Draft this": () => draftThis(field) } : {});
}

// Attaches the resume, or the cover letter, to a field.
async function attach(field, letter) {
  if (!letter && !$("attach").checked) return show("blank", field, "", ["You chose not to attach your resume"]);
  const file = letter ? tailored?.letter : tailored?.resume || profile.file;
  if (!file) return show("blank", field, "", ["Choose your resume file in the panel first"]);
  const problem = await page(field.frameId, "attach", field.inPage, file);
  return problem ? show("blank", field, "", [problem]) : show("filled", field, file.name);
}

// Enters several values, such as skills, in a field that suggests answers while one types.
async function searchForAll(field, values, sources) {
  const missing = [];
  const entered = [];
  for (const value of values) {
    if (stopped) break;
    if (await searchFor(field, value)) entered.push(value); else missing.push(value);
  }
  if (entered.length) show("filled", field, entered.join(", "), sources);
  if (missing.length) show("blank", field, "", [`No suggestion clearly matches “${missing.join("”, “")}”`]);
}

// Types a value, then lets Python pick from what the page suggests. Returns whether it worked.
async function searchFor(field, value) {
  let options = [];
  for (const text of new Set([value, value.split(",")[0]])) {
    options = await page(field.frameId, "search", field.inPage, text);
    if (options.length) break;
  }
  const [choice] = options.length ? await askServer("/answers", [{ ...field, kind: "choice", options, wanted: [value] }]) : [];
  if (choice?.status === "fill" && !await page(field.frameId, "fill", field.inPage, choice.values)) return true;
  await page(field.frameId, "clearSearch", field.inPage);
  return false;
}

// ---------- Blocks, such as one for each job ----------

// Adds a block for each job, school and so on in the resume, and fills it in.
async function fillSections({ frames, done }) {
  for (const frameId of frames) {
    const found = await page(frameId, "sections").catch(() => []);
    if (!found.length) continue;
    const { sections } = await server("/sections", { resume: profile.resume,
      sections: found.map(({ id, label, button }) => ({ id, label, button })) }, { quiet: true });
    for (const section of sections) {
      const { taken } = found.find((s) => s.id === section.id);
      if (taken) {
        show("kept", { ...section, id: `${frameId}:${section.id}` }, "Has entries already, so none were added. Check that they are complete.");
      } else await fillSection(frameId, section, done);
    }
  }
}

// Adds the blocks of one section one by one, and stops at the first that the page does not accept.
async function fillSection(frameId, { id, label, count }, done) {
  for (let row = 0; row < count && !stopped; row++) {
    progress(`Adding ${label} ${row + 1} of ${count}…`);
    let problem = await page(frameId, "addBlock", id, row, label);
    if (!problem) await fillBlock(frameId, label, row, done);
    if (!stopped) problem ||= await page(frameId, "closeBlock");
    if (problem) {
      const left = count - row - 1;
      show("blank", { id: `${frameId}:${id}`, label: `${label} ${row + 1}` }, "",
        [problem, ...(left ? [`${left} more in your resume were not added`] : [])]);
      return;
    }
    // A saved block takes its fields off the page, but what is missing in it still matters.
    for (const item of document.querySelectorAll("#blank li[data-field]")) item.dataset.checked = true;
  }
}

// An answer can make another field appear or go away, so it looks a second time.
async function fillBlock(frameId, label, row, done) {
  for (let round = 0; round < 2 && !stopped; round++) {
    const fields = (await scan([frameId], done, "block"))
      .filter((f) => f.section === label && f.row === row && !done.has(f.id));
    if (!fields.length) return;
    const answers = await askServer("/answers", fields); // from the resume, without AI
    for (const [i, answer] of answers.entries()) {
      done.add(fields[i].id);
      if (!fields[i].value && !stopped) await useAnswer(fields[i], answer);
    }
  }
}

// "Tailor resume": hands the job to the portal, where the user sees and corrects the tailored
// documents. When the user wants them in the form, they come back and are attached at the next click on
// "Fill this form". Only this tab uses them.
import { openPortal } from "./account.js";
import { forServer } from "./answers.js";
import { sameText } from "./facts.js";
import { savedJob } from "./job.js";
import { openPage, page, scan, tabId } from "./page.js";
import { server } from "./server.js";
import { notice, show, state } from "./state.js";

const DOCUMENTS = `documents ${tabId}`;

// Reads the job and the form of this tab, and opens the portal with them.
export async function tailorResume() {
  const frames = await openPage();
  await page(0, "ready", false);
  const saved = await savedJob();
  const posting = saved?.text || await page(0, "posting");
  if (posting.length < 200) throw new Error("There is no job description on this page. Open it, click “Read this job”, and come back.");
  const fields = await scan(frames, new Set(), false);
  const { letter } = await server("/asks-for-letter", { fields: fields.map(forServer) }, { quiet: true });
  const id = crypto.randomUUID();
  const job = { company: "", title: "", ...saved?.about, ...await page(0, "job") };
  await chrome.storage.session.set({ [`tailor ${id}`]: { ...job, posting, letter, tab: tabId, link: await page(0, "address") } });
  openPortal(`/tailor#${chrome.runtime.id}/${id}`);
}

// Shows which documents this tab uses, now and whenever the portal sends some:
// { resume, letter (files as from pack()), letterText, company, title }
export async function followDocuments() {
  chrome.storage.session.onChanged.addListener((changes) => { if (changes[DOCUMENTS]) show({ documents: changes[DOCUMENTS].newValue }); });
  show({ documents: (await chrome.storage.session.get(DOCUMENTS))[DOCUMENTS] });
}

// Goes back to the user's own resume.
export const dropDocuments = () => chrome.storage.session.remove(DOCUMENTS);

// The documents for the job on this page, or null. A tab can move on to another job.
export async function documentsHere() {
  const { documents } = state;
  if (!documents) return null;
  const { title } = await page(0, "job");
  if (!title || !documents.title || sameText(title, documents.title)) return documents;
  notice(`Your tailored resume is for “${documents.title}”, not for this job, so it was not used.`);
  return null;
}

// Adds the job to the user's list of applications, after a click on "I submitted this". ApplyPorter
// cannot know whether the user really submitted, so nothing is added without that click.
import { hasAccount, linkToPortal } from "./account.js";
import { $, element, say } from "./dom.js";
import { page } from "./page.js";
import { savedJob } from "./job.js";
import { server } from "./server.js";

const FIELDS = ["company", "title", "link", "applied_on"];
let known = {}; // what the pages of this application said about the job
let insist = false; // the user wants to add a job that is in the list already

// Today where the user is, as 2027-02-01.
const today = () => new Date().toLocaleDateString("sv");

// Remembers the job when filling in starts, as the page is gone after submitting.
export async function noteJob() {
  if (!hasAccount()) return;
  const link = await page(0, "address");
  const now = { ...(await savedJob())?.about, ...await page(0, "job") };
  const same = known.link && new URL(known.link).origin === new URL(link).origin;
  known = same ? { ...now, ...known } : { link, ...now }; // the first of several pages is the best link
  if (!same) $("submitted-done").replaceChildren();
}

// Shows the button, once there is something to submit.
export function offerToAdd() {
  $("submitted").hidden = !hasAccount();
  $("submitted-start").hidden = false;
  $("submitted-form").hidden = true;
}

// Shows what will be added, so that the user can correct it.
export function checkJob() {
  const values = { company: "", title: "", link: "", ...known, applied_on: today() };
  for (const name of FIELDS) $(`job-${name}`).value = values[name];
  insist = false;
  $("submitted-same").replaceChildren();
  $("submitted-start").hidden = true;
  $("submitted-form").hidden = false;
  $(values.company ? "submitted-add" : "job-company").focus();
}

// Adds the application to the list.
export async function addJob() {
  const job = Object.fromEntries(FIELDS.map((name) => [name, $(`job-${name}`).value.trim()]));
  const { same_link: same } = await server("/applications",
    { ...job, link: job.link || null, source: "extension", again: insist }, { quiet: true });
  if (same) {
    insist = true;
    $("submitted-same").replaceChildren(element("span", `This link is in your list already: ${same.title} at ${same.company}. `),
      linkToPortal("Open it", same.id));
    $("submitted-add").textContent = "Add it anyway";
    return;
  }
  known = {};
  $("submitted-form").hidden = true;
  $("submitted-add").textContent = "Add to my applications";
  $("submitted-done").replaceChildren(element("span", `Added ${job.title} at ${job.company}.`));
  say("");
}

// Adds the job to the user's list of applications, after a click on "I submitted this". ApplyPorter
// cannot know whether the user really submitted, so nothing is added without that click.
import { hasAccount } from "./account.js";
import { page } from "./page.js";
import { savedJob } from "./job.js";
import { server } from "./server.js";
import { say, show, state } from "./state.js";

let known = {}; // what the pages of this application said about the job
let done = ""; // what was added last

// Today where the user is, as 2027-02-01.
const today = () => new Date().toLocaleDateString("sv");

// Remembers the job when filling in starts, as the page is gone after submitting.
export async function noteJob() {
  if (!hasAccount()) return;
  const link = await page(0, "address");
  const now = { ...(await savedJob())?.about, ...await page(0, "job") };
  const same = known.link && new URL(known.link).origin === new URL(link).origin;
  known = same ? { ...now, ...known } : { link, ...now }; // the first of several pages is the best link
  if (!same) done = "";
}

// Shows the button, once there is something to submit.
export const offerToAdd = () => show({ submitted: hasAccount() ? { button: true, done } : null });

// Shows what will be added, so that the user can correct it.
export const checkJob = () => show({ submitted: { done, job: { company: "", title: "", link: "", ...known, applied_on: today() } } });

// Adds the application to the list. job: { company, title, link, applied_on }
export async function addJob(job) {
  const { same_link: same } = await server("/applications",
    { ...job, link: job.link || null, source: "extension", again: !!state.submitted.same }, { quiet: true });
  if (same) return show({ submitted: { ...state.submitted, same } }); // the next click adds it anyway
  known = {};
  done = `Added ${job.title} at ${job.company}.`;
  show({ submitted: { done } });
  say("");
}

// The job that the user applies for: its name in the panel, and its description if that is on another
// page. The description is kept until Chrome closes, for this tab only.
import { openPage, page, tabId } from "./page.js";
import { show } from "./state.js";

const JOB = `job ${tabId}`;

// The job description that the user saved for this tab.
export async function savedJob() {
  const { [JOB]: job } = await chrome.storage.session.get(JOB);
  return job; // { title, text, about (company and title, if the page says so) } or undefined
}

// Shows whether a description is saved.
export const showJob = async () => show({ job: await savedJob() });

// Reads the description on the page that is open now.
export async function readJob() {
  await openPage();
  await page(0, "ready", false);
  const text = await page(0, "posting");
  if (text.length < 200) throw new Error("There is no job description on this page.");
  await chrome.storage.session.set({ [JOB]: { title: text.split("\n")[0].slice(0, 120), text, about: await page(0, "job") } });
  await showJob();
}

// Removes the saved description.
export async function forgetJob() {
  await chrome.storage.session.remove(JOB);
  await showJob();
}

// Shows the title of the tab. Chrome tells it; the page itself is not read before a click.
export async function showPageTitle() {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  show({ page: { title: tab?.title, host: tab?.url && new URL(tab.url).host } });
}

// A form can be embedded from a job site that the click on the icon does not cover. This offers to
// allow that site. after: what to do then.
export async function offerAccess(after) {
  const origins = [...new Set(await page(0, "embedded"))].map((o) => `${o}/*`);
  if (!origins.length || await chrome.permissions.contains({ origins })) return;
  show({ allow: { hosts: origins.map((o) => new URL(o).host).join(", "),
    action: async () => { if (await chrome.permissions.request({ origins })) await after(); } } });
}

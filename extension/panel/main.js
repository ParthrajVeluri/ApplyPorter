// Starts the panel, and passes on what the job page reports. Start reading here. The views, which
// say what each button does, are in web/src/panel/.
//
//   filling.js    fills in the page          results.js   the lists that show what happened
//   answers.js    asks the server            drafts.js    drafts and their warnings
//   page.js       reaches the job page       job.js       the job and its description
//   profile.js    the resume and the folder  facts.js     keeps the facts safe
//   learning.js   learns from the user       state.js     what the panel shows
//   storage.js    files and settings         costs.js     counts what a page has used
//   server.js     sends requests             submitted.js adds the job to the list of applications
//   account.js    the login                  tailor.js    tailored documents
import { checkLogin, setUpLogin } from "./account.js";
import { draftEdited, draftReviewed } from "./drafts.js";
import { watchPage } from "./filling.js";
import { showJob, showPageTitle } from "./job.js";
import { learnFrom, sorted, usedFacts } from "./learning.js";
import { tabId } from "./page.js";
import { load, refresh, showProfile } from "./profile.js";
import { dropItem } from "./results.js";
import { serverInfo } from "./server.js";
import { guard, say, show, state } from "./state.js";
import { followDocuments } from "./tailor.js";

// Turns "learn" or "decline" in the settings on or off, and remembers it.
export async function switchSetting(name, on) {
  show({ [name]: on });
  await chrome.storage.local.set({ [name]: on });
  if (name === "learn") await watchPage(on);
}

// The page reports a draft that the user edited, cleared or marked as reviewed, and the fields that
// the user filled in.
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.tab?.id !== tabId) return;
  const idOf = (id) => `${sender.frameId}:${id}`;
  if (message.reviewed) draftReviewed(idOf(message.reviewed), message.text);
  if (message.edited) draftEdited(idOf(message.edited), message.text);
  if (!message.observed) return;
  const observed = message.observed.map((o) => ({ ...o, id: idOf(o.id) }));
  for (const { id } of observed) dropItem("blank", id);
  if (state.learn) learnFrom(observed.map((o) => ({ ...o, fact: usedFacts.get(o.id) || null, ...sorted.get(o.id) })));
});

document.addEventListener("facts changed", () => { if (state.profile) showProfile(); }); // also by another panel
chrome.tabs.onUpdated.addListener((id, change) => { if (id === tabId && (change.title || change.url)) showPageTitle(); });
chrome.storage.local.get({ learn: true, decline: true }).then(show);
serverInfo().then((info) => setUpLogin(info.login)).catch((err) => say(err.message));
guard(async () => {
  await Promise.all([showPageTitle(), showJob()]);
  await load();
  await followDocuments();
  // The profile and the login may have changed in the portal.
  window.addEventListener("focus", () => { refresh().catch(() => {}); checkLogin().catch(() => {}); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkLogin().catch(() => {}); });
})();

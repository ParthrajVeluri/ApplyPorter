// Starts the panel: connects the buttons in panel.html to what they do. Start reading here.
//
//   filling.js    fills in the page          results.js   the lists that show what happened
//   answers.js    asks the server            drafts.js    drafts and their warnings
//   page.js       reaches the job page       job.js       the job and its description
//   profile.js    the resume and the folder  facts.js     keeps the facts safe
//   learning.js   learns from the user       fact-list.js the list of facts
//   storage.js    files and settings         costs.js     counts what a page has used
//   server.js     sends requests             dom.js       small helpers
//   account.js    the login                  submitted.js adds the job to the list of applications
//   tailor.js     tailored documents
import { SERVER } from "../config.js";
import { logInWithGoogle, logOut, setUpLogin, setUpLoginForm } from "./account.js";
import { $, guard, openTab, say, setUpTabs } from "./dom.js";
import { draftEdited, draftReviewed } from "./drafts.js";
import { addFact, followFacts, tidyUp } from "./fact-list.js";
import { fill, stop, watchPage } from "./filling.js";
import { forgetJob, readJob, showJob, showPageTitle } from "./job.js";
import { learnFrom, sorted, usedFacts } from "./learning.js";
import { tabId } from "./page.js";
import { chooseResume, importFacts, importResume, load, pickFolder, reconnect, refresh } from "./profile.js";
import { dropItem } from "./results.js";
import { inDevMode, serverInfo } from "./server.js";
import { download, profile } from "./storage.js";
import { addJob, checkJob } from "./submitted.js";
import { dropDocuments, followDocuments, showTailorButton, tailorResume } from "./tailor.js";

// ---------- Buttons ----------

const CLICKS = {
  "fill": fill, "stop": stop, "read-job": readJob, "forget-job": forgetJob, "open-facts": () => openTab("profile"),
  "pick-folder": pickFolder, "reconnect": reconnect, "add-fact": addFact, "tidy-start": tidyUp,
  "learn-again": () => learnFrom([]), "export-resume": () => download("resume.json", profile.resume),
  "export-facts": () => download("facts.json", profile.facts),
  "google": logInWithGoogle, "log-out": logOut, "submitted-start": checkJob,
  "tailor": tailorResume, "tailored-drop": dropDocuments,
};
for (const [id, action] of Object.entries(CLICKS)) $(id).onclick = guard(() => action());

$("submitted-form").onsubmit = (event) => { event.preventDefault(); guard(addJob)(); };
setUpLoginForm();

const FILES = { "resume-file": chooseResume, "import-resume": importResume, "import-facts": importFacts };
for (const [id, action] of Object.entries(FILES)) {
  $(id).onchange = guard(async ({ target }) => {
    const [file] = target.files;
    target.value = ""; // so that the same file can be chosen again
    if (file) await action(file);
  });
}

// The switches in the settings are remembered. Whether to attach the resume is asked anew each time.
for (const name of ["learn", "decline"]) {
  $(name).onchange = guard(async () => {
    await chrome.storage.local.set({ [name]: $(name).checked });
    if (name === "learn") await watchPage($("learn").checked);
  });
}

// ---------- Messages from the job page ----------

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
  if ($("learn").checked) learnFrom(observed.map((o) => ({ ...o, fact: usedFacts.get(o.id) || null, ...sorted.get(o.id) })));
});

// ---------- What the server says about itself ----------

// Tells the user who gets their text. In dev mode, it also shows the technical details.
function showServer({ provider, cached, models, on_gpu: share }) {
  const openai = provider === "openai";
  const dev = inDevMode();
  const local = dev ? "an AI model running on your computer" : "an AI model on the ApplyPorter server";
  $("provider").textContent = openai ? "Your text is sent to OpenAI. Details are in Settings." : `Uses ${local}.`;
  $("privacy").textContent = openai
    ? "Your resume, extra facts, form questions and part of the job page are sent to OpenAI. " +
      "OpenAI does not train on them unless you opt in, but may keep them for up to 30 days to check for abuse" +
      (cached ? ", and keeps an encrypted form of your profile for up to 24 hours. " : ". ") +
      "Private facts and self-identification answers, such as gender or disability, are not sent to OpenAI. " +
      "They do go to the ApplyPorter server while a form is filled in, which does not store them."
    : `Your data goes to ${local}.`;
  $("developer").hidden = $("technical").hidden = !dev;
  if (!dev) return;
  $("technical-text").textContent = `Dev mode. Model: ${models.join(", ")} (${provider})` +
    (typeof share === "number" ? `, ${Math.round(share * 100)}% on the graphics card.` : ".");
  $("test-pages").href = `${SERVER}/`;
}

// ---------- Start ----------

setUpTabs();
openTab("fill");
followFacts();
chrome.tabs.onUpdated.addListener((id, change) => { if (id === tabId && (change.title || change.url)) showPageTitle(); });
chrome.storage.local.get({ learn: true, decline: true }).then(({ learn, decline }) => {
  $("learn").checked = learn;
  $("decline").checked = decline;
});
serverInfo().then(async (info) => { showServer(info); await setUpLogin(info.login); showTailorButton(); }).catch((err) => say(err.message));
guard(async () => {
  await Promise.all([showPageTitle(), showJob()]);
  await load();
  await followDocuments();
  window.addEventListener("focus", () => refresh().catch(() => {})); // it may have changed in the portal
})();

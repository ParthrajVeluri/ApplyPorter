// The resume and the folder: choosing, reading, saving, exporting and importing.
import { loadDrafts } from "./drafts.js";
import { changeFacts, classifyFacts, mergeFacts, parseFacts } from "./facts.js";
import { learnFrom } from "./learning.js";
import { openTab, show } from "./state.js";
import { disk, pack, profile, recall, remember } from "./storage.js";
import * as shared from "../shared/resume.js";
import { parseResume, readAgain, readResumeFile, save } from "../shared/resume.js";

let opening = false; // a folder that the user chose is shown only once it is loaded and remembered

// Shows the resume, the folder and the facts as they are now.
export const showProfile = () => show({ profile: { ...profile }, ...!opening && { folder: disk.folder?.name ?? null } });

// ---------- Saving and loading ----------

// Reads the folder, with the drafts that only the panel uses.
export const loadFolder = () => shared.loadFolder(loadDrafts);

// Loads the profile when the panel opens, from the folder or from the browser's storage.
export async function load() {
  disk.folder = null;
  const known = await recall("folder").catch(() => null);
  if (known) {
    if (await known.queryPermission({ mode: "readwrite" }) === "granted") {
      disk.folder = known;
      await loadFolder();
    } else {
      show({ reconnect: true }); // asking again needs a click
    }
  }
  if (!disk.folder) {
    Object.assign(profile, await chrome.storage.session.get(["resume", "file"]));
    await changeFacts((facts) => facts);
    await loadDrafts();
  }
  showProfile();
  openTab(profile.resume ? "fill" : "profile");
}

// Reads the folder again, as the user may have changed the profile in the portal.
export async function refresh() {
  if (!disk.folder) return;
  await readAgain();
  showProfile();
}

// ---------- What the user can do ----------

// Starts using a folder that the user chose, and remembers it.
export async function useFolder(handle) {
  if (await handle.requestPermission({ mode: "readwrite" }) !== "granted") {
    throw new Error("Chrome was not allowed to use the folder. Your profile is kept until Chrome closes.");
  }
  disk.folder = handle;
  opening = true;
  try {
    await loadFolder().catch((err) => { disk.folder = null; throw err; });
    await remember("folder", handle);
  } finally {
    opening = false;
    showProfile();
  }
  show({ reconnect: false });
  learnFrom([]); // answers that could not be saved while the folder was not available
}

// Lets the user choose a folder.
export async function pickFolder() {
  if (!window.showDirectoryPicker) throw new Error("This browser cannot save to a folder. Use Export instead.");
  const handle = await showDirectoryPicker({ id: "applyporter", mode: "readwrite" });
  await useFolder(handle);
}

// Asks Chrome for access to the folder again.
export async function reconnect() {
  await useFolder(await recall("folder"));
  if (profile.resume) openTab("fill");
}

// Lets the server read the resume file, and lists what the user should check in the result.
async function readResume() {
  show({ reading: "" });
  try {
    show({ notes: await readResumeFile({ waiting: (time) => show({ reading: time }) }) });
  } finally {
    show({ reading: null });
    showProfile();
  }
}

// Takes a resume file and has it read. Choosing the same file again reads it again.
export async function chooseResume(file) {
  if (profile.resume && profile.file && !confirm(
    `Read ${file.name}? This replaces what was read before, with everything you corrected in it. Your facts stay.`)) return;
  // An imported or saved resume.json without its original file only needs the file.
  const known = profile.resume && !profile.file;
  profile.file = await pack(file);
  await save("file");
  showProfile();
  if (!known) await readResume();
}

// Uses a resume.json that was exported before.
export async function importResume(file) {
  profile.resume = parseResume(await file.text());
  await save("resume");
  showProfile();
}

// Adds the facts of a facts.json that was exported before.
export async function importFacts(file) {
  await mergeFacts(parseFacts(await file.text()));
  classifyFacts().catch(() => {}); // tried again before filling
}

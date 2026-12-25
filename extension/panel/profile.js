// The resume and the folder: choosing, reading, saving, exporting and importing.
import { $, element, openTab } from "./dom.js";
import { loadDrafts } from "./drafts.js";
import { showFacts } from "./fact-list.js";
import { changeFacts, classifyFacts, loadFacts, mergeFacts, parseFacts } from "./facts.js";
import { learnFrom } from "./learning.js";
import { server } from "./server.js";
import { disk, pack, profile, recall, remember, toBytes, toText } from "./storage.js";

// Reads the text of a resume.json, and refuses anything else.
function parseResume(text) {
  const resume = JSON.parse(text);
  if (!resume || typeof resume !== "object" || !resume.contact) {
    throw new Error("resume.json does not look like a resume read by ApplyPorter");
  }
  return resume;
}

// Shows the resume, the folder and the facts as they are now.
export function showProfile() {
  const { resume, file } = profile;
  $("place").textContent = disk.folder ? `“${disk.folder.name}” on this device`
    : "The browser, until Chrome closes. Choose a folder to keep it.";
  $("pick-folder").textContent = disk.folder ? "Change" : "Choose";
  $("transfer").hidden = !!disk.folder;
  const readAs = resume && `read as ${resume.contact.name || "no name found"}`;
  $("resume-state").textContent = !resume ? "None yet" : file ? `${file.name}, ${readAs}`
    : `${readAs[0].toUpperCase()}${readAs.slice(1)}. Choose the original file too, so it can be attached.`;
  $("resume-action").textContent = file ? "Replace" : "Choose";
  $("read-again").hidden = !file || !resume;
  $("export-resume").disabled = !resume;
  $("attach-name").textContent = file?.name || "No file chosen yet";
  $("fill").disabled = !resume;
  showFacts();
}

// ---------- Saving and loading ----------

// Saves "resume" or "file". Facts are saved by changeFacts().
async function save(part) {
  if (!disk.folder) {
    await chrome.storage.session.set({ [part]: profile[part] });
  } else if (part === "file") {
    await saveFile();
  } else {
    await disk.write("resume.json", toText(profile.resume));
  }
}

// Saves the original resume. A different file with the same name is only replaced if the user agrees.
async function saveFile() {
  const { name, data } = profile.file;
  const old = await disk.read(name);
  if (!old || (await pack(old)).data !== data) {
    if (old && !confirm(`Replace the ${name} that is already in the folder?`)) {
      profile.file.name = name.replace(/(\.[^.]*)?$/, ` ${Date.now()}$1`);
    }
    await disk.write(profile.file.name, toBytes(data));
  }
  await remember("resume name", profile.file.name);
}

// Reads the folder, and saves in it what was entered before it was opened.
export async function loadFolder() {
  const resume = await disk.read("resume.json");
  const name = await recall("resume name");
  const file = name && await disk.read(name);
  // Read everything before changing anything, so a damaged file loses nothing.
  const read = { resume: resume && parseResume(await resume.text()), file: file && await pack(file) };
  await loadFacts();
  await loadDrafts();
  for (const part of ["resume", "file"]) {
    const differs = profile[part] && read[part] && toText(profile[part]) !== toText(read[part]);
    const keepMine = differs && part === "resume" && !confirm(
      "The folder already has a different resume.json. OK uses the one in the folder. " +
      "Cancel replaces it with the one shown in the panel.");
    if (read[part] && !keepMine) profile[part] = read[part];
    else if (profile[part]) await save(part);
  }
  await chrome.storage.session.remove(["resume", "file", "facts", "drafts"]); // the folder has them now
}

// Loads the profile when the panel opens, from the folder or from the browser's storage.
export async function load() {
  disk.folder = null;
  const known = await recall("folder").catch(() => null);
  if (known) {
    if (await known.queryPermission({ mode: "readwrite" }) === "granted") {
      disk.folder = known;
      await loadFolder();
    } else {
      $("reconnect-box").hidden = false; // asking again needs a click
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

// ---------- What the user can do ----------

// Starts using a folder that the user chose.
export async function useFolder(handle) {
  if (await handle.requestPermission({ mode: "readwrite" }) !== "granted") {
    throw new Error("Chrome was not allowed to use the folder. Your profile is kept until Chrome closes.");
  }
  disk.folder = handle;
  try { await loadFolder(); } catch (err) { disk.folder = null; throw err; } finally { showProfile(); }
  $("reconnect-box").hidden = true;
  learnFrom([]); // answers that could not be saved while the folder was not available
}

// Lets the user choose a folder, and remembers it.
export async function pickFolder() {
  if (!window.showDirectoryPicker) throw new Error("This browser cannot save to a folder. Use Export instead.");
  const handle = await showDirectoryPicker({ id: "applyporter", mode: "readwrite" });
  await useFolder(handle);
  await remember("folder", handle);
}

// Asks Chrome for access to the folder again.
export async function reconnect() {
  await useFolder(await recall("folder"));
  if (profile.resume) openTab("fill");
}

// Lets the server read the resume file, and lists what the user should check in the result.
export async function readResume() {
  $("fill").disabled = true;
  const waiting = (time) => { $("resume-state").textContent = `Reading your resume… ${time}`; };
  waiting("");
  try {
    const { resume, invented, missing } = await server("/resume", { name: profile.file.name, data: profile.file.data }, { waiting });
    profile.resume = resume;
    await save("resume");
    const notes = [...invented.map((v) => `Not word for word in your resume: ${v}`),
      ...missing.map((v) => `Possibly missed: ${v}`)];
    $("resume-check").hidden = !notes.length;
    $("resume-check").querySelector("summary").textContent = `${notes.length} things to check in resume.json`;
    $("resume-check").querySelector("ul").replaceChildren(...notes.map((n) => element("li", n)));
  } finally { showProfile(); }
}

// Takes a new resume file and has it read.
export async function chooseResume(file) {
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

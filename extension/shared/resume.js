// The resume: the original file, and resume.json with what was read from it. The panel and the portal
// both use this.
import { changeFacts, loadFacts } from "./facts.js";
import { app, disk, pack, profile, recall, remember, toBytes, toText } from "./files.js";

const RESUME = "resume.json";
const SETTINGS = "applyporter.json"; // says which file in the folder is the original resume

// Reads the text of a resume.json, and refuses anything else.
export function parseResume(text) {
  const resume = JSON.parse(text);
  if (!resume || typeof resume !== "object" || !resume.contact) {
    throw new Error("resume.json does not look like a resume read by ApplyPorter");
  }
  return resume;
}

// ---------- Saving ----------

// Saves "resume" or "file". Facts are saved by changeFacts().
export async function save(part) {
  if (!disk.folder) await app.session.set({ [part]: profile[part] });
  else if (part === "file") await saveFile();
  else await disk.write(RESUME, toText(profile.resume));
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
  await rememberName(profile.file.name);
}

// Notes in the folder which file is the resume, so that the panel and the portal use the same one.
async function rememberName(name) {
  await disk.write(SETTINGS, toText({ ...await readSettings(), resume_file: name }));
  await remember("resume name", name);
}

// What is in applyporter.json. It can be made again, so a damaged one counts as empty.
async function readSettings() {
  try { return JSON.parse(await (await disk.read(SETTINGS)).text()) || {}; } catch { return {}; }
}

// Saves a resume that the user corrected. Asks first if another window changed the file meanwhile.
// Returns whether it was saved.
export async function replaceResume(next) {
  const { resume } = disk.folder ? await readBoth() : {};
  if (resume && toText(resume) !== toText(profile.resume) && !confirm(
    "resume.json was changed in another window. OK replaces it with what you see here.")) return false;
  profile.resume = next;
  await save("resume");
  return true;
}

// Lets the server read the resume file, which costs a model call. Returns what the user should check.
// options: for app.server().
export async function readResumeFile(options) {
  const { name, data } = profile.file;
  const { resume, invented, missing } = await app.server("/resume", { name, data }, options);
  profile.resume = resume;
  await save("resume");
  return [...invented.map((v) => `Not word for word in your resume: ${v}`), ...missing.map((v) => `Possibly missed: ${v}`)];
}

// ---------- Loading ----------

// The resume and the original file as they are in the folder, or null for what is not there.
async function readBoth() {
  const resume = await disk.read(RESUME);
  const { resume_file: noted } = await readSettings();
  const name = noted || await recall("resume name"); // earlier versions only kept it in the browser
  const file = name && await disk.read(name);
  if (file && !noted) await rememberName(name);
  return { resume: resume && parseResume(await resume.text()), file: file && await pack(file) };
}

// Reads the folder, and saves in it what was entered before it was opened. more: what else to load.
export async function loadFolder(more = async () => {}) {
  const read = await readBoth(); // before changing anything, so a damaged file loses nothing
  await loadFacts();
  await more();
  for (const part of ["resume", "file"]) {
    const differs = profile[part] && read[part] && toText(profile[part]) !== toText(read[part]);
    const keepMine = differs && part === "resume" && !confirm(
      "The folder already has a different resume.json. OK uses the one in the folder. " +
      "Cancel replaces it with the one shown here.");
    if (read[part] && !keepMine) profile[part] = read[part];
    else if (profile[part]) await save(part);
  }
  await app.session.remove(["resume", "file", "facts", "drafts"]); // the folder has them now
}

// Takes over what another window changed in the folder.
export async function readAgain() {
  const { resume, file } = await readBoth();
  if (resume) profile.resume = resume;
  if (file) profile.file = file;
  await changeFacts((facts) => facts);
}

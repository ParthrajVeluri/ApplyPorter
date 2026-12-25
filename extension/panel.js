// The side panel: keeps the profile on the user's device and runs the filling, on click only.
// Which answer goes where is decided by the Python server.
const tabId = Number(new URLSearchParams(location.search).get("tab"));
const $ = (id) => document.getElementById(id);

const profile = { resume: null, file: null, facts: [] }; // file: { name, type, data (base64) }
let folder = null; // the chosen folder, or null when session storage is used
let stopped = false;
let pageText = ""; // the job posting
let whole = null; // the profile as it is sent to the server
const usedFacts = new Map(); // field id -> id of the fact that was filled in
const sorted = new Map(); // field id -> what filling found out about the question

function notice(text) { // stays visible, unlike say()
  $("notice").textContent = text;
  $("notice").hidden = false;
}

function say(text) {
  $("message").textContent = text;
  $("message").hidden = !text;
}

// Runs a click handler and shows what went wrong, if anything.
const guard = (action) => async (...args) => {
  say("");
  try { await action(...args); } catch (err) {
    if (err.name !== "AbortError") say(err.message); // AbortError: the user closed a file dialog
  }
};

let pending = null; // cancels the request that the Stop button should end

// Shows how long the model has been busy, and warns if it runs on the slow processor.
function showWaiting() {
  const start = Date.now();
  let slow = "";
  let check = 5; // the next second at which to ask the server
  const tick = setInterval(async () => {
    const seconds = Math.round((Date.now() - start) / 1000);
    $("waiting").textContent = `Waiting for the AI model: ${seconds} s. ${slow}`;
    $("waiting").hidden = false;
    if (seconds >= check) {
      check = seconds + 10;
      const { on_gpu: share } = await server("/health").catch(() => ({}));
      slow = typeof share === "number" && share < 0.5
        ? "It is running mostly on the processor instead of the graphics card, which is many times " +
          "slower. Close programs that use the graphics card, then restart server.py." : "";
    }
  }, 1000);
  return () => { clearInterval(tick); $("waiting").hidden = true; };
}

// quiet: runs in the background, without the waiting time or the Stop button.
async function server(path, body, quiet = !body) {
  let response;
  const done = quiet ? () => {} : showWaiting();
  const cancel = new AbortController();
  if (!quiet) pending = cancel;
  try {
    response = await fetch(SERVER + path, body && {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: cancel.signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error("The ApplyPorter server is not running. Start it with: .venv/bin/python server.py");
  } finally { done(); }
  const reply = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(reply.error || `The server had a problem (${response.status})`);
  return reply;
}

// ---------- What it costs ----------
// The server keeps nothing, so the panel counts what this page and this application have used.

let use = { before: 0, questions: 0, drafts: 0, pages: false }; // of this page, sent with every request
let application = null; // { key, pages: { address or step: dollars } }

// Workday and others keep one address for a job and add the steps after "/apply".
function applicationKey(address, step) {
  const { origin, pathname } = new URL(address);
  const [job, apply] = pathname.split(/\/apply(?=\/|$)/);
  return origin + (apply !== undefined ? job : step ? "" : pathname);
}

async function openApplication(address, step) {
  const key = applicationKey(address, step);
  const { applications = {} } = await chrome.storage.session.get("applications"); // amounts only
  application = applications[key] || { key, pages: {} };
  application.page = step ? `step ${step.now}` : address.split("#")[0];
}

const cents = (dollars) => `${(dollars * 100).toFixed(3)} cents`;
async function addCost(spent, separate = false) {
  if (!separate) use = { ...use, before: spent.before + spent.dollars, questions: spent.questions, drafts: spent.drafts };
  const { pages, page: name, key } = application;
  pages[name] = (pages[name] || 0) + spent.dollars;
  const { applications = {} } = await chrome.storage.session.get("applications");
  await chrome.storage.session.set({ applications: { ...applications, [key]: application } });
  const all = Object.values(pages);
  $("cost").hidden = false;
  $("cost").textContent = (use.before ? `This page cost about ${cents(use.before)}` +
    (spent.limit && !separate ? ` (limit ${cents(spent.limit)}).` : ".") : "This page needed no AI, so it cost nothing.") +
    (all.length > 1 || all[0] !== use.before ? ` This application so far: ${cents(all.reduce((a, b) => a + b, 0))}.` : "");
}

// ---------- Saving the profile: resume.json and facts.json are separate files ----------

// A folder handle can only be kept in IndexedDB. No personal content is stored there.
function database(mode, action) {
  return new Promise((done, fail) => {
    const open = indexedDB.open("applyporter", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("settings");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const request = action(open.result.transaction("settings", mode).objectStore("settings"));
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    };
  });
}
const recall = (key) => database("readonly", (s) => s.get(key));
const keep = (key, value) => database("readwrite", (s) => s.put(value, key));

async function readFile(name) {
  try {
    return await (await folder.getFileHandle(name)).getFile();
  } catch (err) {
    if (err.name === "NotFoundError") return null;
    throw err;
  }
}

async function writeFile(name, content) {
  const writer = await (await folder.getFileHandle(name, { create: true })).createWritable();
  await writer.write(content);
  await writer.close();
}

const toText = (value) => JSON.stringify(value, null, 2) + "\n";
const toBytes = (data) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

async function pack(file) {
  const url = await new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(file);
  });
  return { name: file.name, type: file.type, data: url.slice(url.indexOf(",") + 1) };
}

function parseResume(text) {
  const resume = JSON.parse(text);
  if (!resume || typeof resume !== "object" || !resume.contact) {
    throw new Error("resume.json does not look like a resume read by ApplyPorter");
  }
  return resume;
}

// part: "resume" or "file". Facts are saved by changeFacts().
async function save(part) {
  if (!folder) {
    await chrome.storage.session.set({ [part]: profile[part] });
  } else if (part === "file") {
    const { name, data } = profile.file;
    const old = await readFile(name);
    if (!old || (await pack(old)).data !== data) {
      if (old && !confirm(`Replace the ${name} that is already in the folder?`)) {
        profile.file.name = name.replace(/(\.[^.]*)?$/, ` ${Date.now()}$1`);
      }
      await writeFile(profile.file.name, toBytes(data));
    }
    await keep("resume name", profile.file.name);
  } else {
    await writeFile("resume.json", toText(profile.resume));
  }
}

async function loadFolder() {
  const resume = await readFile("resume.json");
  const name = await recall("resume name");
  const file = name && await readFile(name);
  // Read everything before changing anything, so a damaged file loses nothing.
  const read = { resume: resume && parseResume(await resume.text()), file: file && await pack(file) };
  await loadFacts();
  await loadDrafts();
  for (const part of ["resume", "file"]) {
    const differs = profile[part] && read[part] && toText(profile[part]) !== toText(read[part]);
    if (read[part] && !(differs && part === "resume" && !confirm(
      "The folder already has a different resume.json. OK uses the one in the folder. " +
      "Cancel replaces it with the one shown in the panel."))) profile[part] = read[part];
    else if (profile[part]) await save(part);
  }
  await chrome.storage.session.remove(["resume", "file", "facts", "drafts"]); // the folder has them now
}

async function load() {
  folder = null;
  const known = await recall("folder").catch(() => null);
  if (known) {
    if (await known.queryPermission({ mode: "readwrite" }) === "granted") {
      folder = known;
      await loadFolder();
    } else {
      $("reconnect").hidden = false; // asking again needs a click
    }
  }
  if (!folder) {
    Object.assign(profile, await chrome.storage.session.get(["resume", "file"]));
    await changeFacts((facts) => facts);
    await loadDrafts();
  }
  showProfile();
  $("profile").open = !profile.resume;
}

async function useFolder(handle) {
  if (await handle.requestPermission({ mode: "readwrite" }) !== "granted") {
    throw new Error("Chrome was not allowed to use the folder. Your profile is kept until Chrome closes.");
  }
  folder = handle;
  try { await loadFolder(); } catch (err) { folder = null; throw err; } finally { showProfile(); }
  $("reconnect").hidden = true;
  learnFrom([]); // answers that could not be saved while the folder was not available
}

$("pick-folder").onclick = guard(async () => {
  if (!window.showDirectoryPicker) throw new Error("This browser cannot save to a folder. Use Export instead.");
  const handle = await showDirectoryPicker({ id: "applyporter", mode: "readwrite" });
  await useFolder(handle);
  await keep("folder", handle);
});
$("reconnect").onclick = guard(async () => useFolder(await recall("folder")));

function download(name, value) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([toText(value)], { type: "application/json" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
$("export-resume").onclick = () => download("resume.json", profile.resume);
$("export-facts").onclick = () => download("facts.json", profile.facts);

const importer = (use) => guard(async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  await use(await file.text());
  showProfile();
});
$("import-resume").onchange = importer(async (text) => {
  profile.resume = parseResume(text);
  await save("resume");
});
$("import-facts").onchange = importer(async (text) => {
  await mergeFacts(parseFacts(text));
  classifyFacts().catch(() => {}); // tried again before filling
});

// ---------- Editing the profile ----------

function showProfile() {
  const { resume, file } = profile;
  $("place").textContent = folder ? `Folder “${folder.name}” on this device`
    : "Kept in the browser until Chrome closes. Choose a folder to save it.";
  $("transfer").hidden = !!folder;
  $("resume-state").textContent = !resume ? "No resume yet."
    : `Read: ${resume.contact.name || "no name found"}. ` +
      (file ? `File to attach: ${file.name}` : "Choose the original file too, so it can be attached.");
  $("read-again").hidden = !file || !resume;
  $("export-resume").disabled = !resume;
  $("fill").disabled = !resume;
  showFacts();
}

async function readResume() {
  $("resume-state").textContent = "Reading your resume…";
  $("fill").disabled = true;
  try {
    const { resume, invented, missing } = await server("/resume", { name: profile.file.name, data: profile.file.data });
    profile.resume = resume;
    await save("resume");
    const notes = [...invented.map((v) => `Not word for word in your resume: ${v}`),
      ...missing.map((v) => `Possibly missed: ${v}`)];
    $("resume-check").hidden = !notes.length;
    $("resume-check").querySelector("summary").textContent = `${notes.length} things to check in resume.json`;
    $("resume-check").querySelector("ul").replaceChildren(...notes.map((n) => element("li", n)));
  } finally { showProfile(); }
}

$("resume-file").onchange = guard(async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  // An imported or saved resume.json without its original file only needs the file.
  const known = profile.resume && !profile.file;
  profile.file = await pack(file);
  await save("file");
  showProfile();
  if (!known) await readResume();
});
$("read-again").onclick = guard(readResume);

// ---------- Filling the form ----------

function element(tag, text, className = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = className;
  return el;
}

// Calls a function of content.js in one frame of the page.
async function page(frameId, name, ...args) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: (n, a) => window.applyPorter[n](...a),
    args: [name, args],
  });
  return result;
}

async function openPage() {
  let frames;
  try {
    frames = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["dates.js", "content.js"] });
  } catch {
    throw new Error("ApplyPorter has no access to this page. Click its icon in the toolbar on this tab, then try again.");
  }
  return frames.map((f) => f.frameId);
}

async function scan(frames, done = new Set(), open = true) {
  const found = [];
  for (const frameId of frames) {
    const known = [...done].filter((id) => id.startsWith(`${frameId}:`)).map((id) => id.slice(id.indexOf(":") + 1));
    // Embedded frames, such as ads and captchas, can go away while the form is filled in.
    const fields = await page(frameId, "scan", open, known).catch((err) => { if (!frameId) throw err; });
    for (const field of fields || []) {
      found.push({ ...field, id: `${frameId}:${field.id}`, frameId, inPage: field.id });
    }
  }
  return found;
}

const forServer = ({ id, label, kind, options, required, max_length, field, autocomplete, group, section, row }) =>
  ({ id, label, kind, options, required, max_length, field, autocomplete, group, section, row });

// Asks the server for answers, with what it needs to know about this page.
async function askServer(path, fields, page = use) {
  const reply = await server(path, { profile: whole, fields, posting: pageText, page, numbers });
  await addCost(reply.spent, page !== use);
  await keepNumbers(reply.numbers);
  return reply.answers;
}

const titleOf = ({ label, required, section, row }) => (section && row >= 0 ? `${section} ${row + 1}: ` : "") + label + (required ? " *" : "");

function show(list, field, answer, notes = [], actions = {}) {
  const item = element("li", "");
  item.dataset.field = field.id;
  item.append(element("div", titleOf(field), "question"));
  if (answer) item.append(element("div", answer, "answer"));
  for (const note of notes) item.append(element("div", note, "hint"));
  const button = (text, action) => {
    const b = element("button", text);
    b.onclick = guard(action);
    item.append(b);
  };
  if (field.inPage) button("Go to field", () => page(field.frameId, "show", field.inPage));
  for (const [text, action] of Object.entries(actions)) button(text, action);
  $(list).querySelector("ul").append(item);
  $(list).hidden = false;
  return item;
}

function dropItem(list, id) {
  document.querySelector(`#${list} li[data-field="${id}"]`)?.remove();
  $(list).hidden = !$(list).querySelector("li[data-field]");
}

// The page reports a draft that the user edited, cleared or marked as reviewed, and the
// fields that the user filled in.
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.tab?.id !== tabId) return;
  if (message.reviewed) draftReviewed(`${sender.frameId}:${message.reviewed}`, message.text);
  if (message.edited) draftEdited(`${sender.frameId}:${message.edited}`, message.text);
  if (!message.observed) return;
  const observed = message.observed.map((o) => ({ ...o, id: `${sender.frameId}:${o.id}` }));
  for (const { id } of observed) dropItem("blank", id);
  if ($("learn").checked) learnFrom(observed.map((o) => ({ ...o, fact: usedFacts.get(o.id) || null, ...sorted.get(o.id) })));
});

$("learn").onchange = guard(async () => {
  await chrome.storage.local.set({ learn: $("learn").checked });
  for (const frameId of watched) await page(frameId, "watch", $("learn").checked).catch(() => {});
});
let watched = []; // frames of the page where the user clicked Fill

async function useAnswer(field, answer) {
  if (answer.status === "draft") return enterDraft(field, answer);
  if (answer.status === "blank") return showBlank(field, answer);
  if (answer.status === "attach") {
    if (!$("attach").checked) return show("blank", field, "", ["You chose not to attach your resume"]);
    if (!profile.file) return show("blank", field, "", ["Choose your resume file in the panel first"]);
    const problem = await page(field.frameId, "attach", field.inPage, profile.file);
    return problem ? show("blank", field, "", [problem]) : show("filled", field, profile.file.name);
  }
  let { values, sources } = answer;
  if (field.kind === "search") {
    const missing = [];
    const entered = [];
    for (const value of values) {
      if (stopped) break;
      if (await searchFor(field, value)) entered.push(value); else missing.push(value);
    }
    if (entered.length) show("filled", field, entered.join(", "), sources);
    if (missing.length) show("blank", field, "", [`No suggestion clearly matches “${missing.join("”, “")}”`]);
    return;
  }
  const problem = await page(field.frameId, "fill", field.inPage, values);
  if (problem) show("blank", field, "", [problem, `Suggested: ${values.join(", ")}`]);
  else {
    show("filled", field, values.join(", "), sources);
    if (answer.fact) usedFacts.set(field.id, answer.fact);
  }
}

// Types a value, then lets Python pick from what the page suggests.
async function searchFor(field, value) {
  let options = [];
  for (const text of new Set([value, value.split(",")[0]])) {
    options = await page(field.frameId, "search", field.inPage, text);
    if (options.length) break;
  }
  const [choice] = options.length
    ? await askServer("/answers", [{ ...forServer(field), kind: "choice", options, wanted: [value] }]) : [];
  if (choice?.status === "fill" && !await page(field.frameId, "fill", field.inPage, choice.values)) return true;
  await page(field.frameId, "clearSearch", field.inPage);
  return false;
}

function showBlank(field, answer) {
  if (!answer.reason) return; // nothing for the user to do
  show("blank", field, "", [answer.reason], answer.may_draft ? { "Draft this": () => draftThis(field) } : {});
}

// Adds a block for each job, school and so on in the resume, and fills it in.
async function fillSections(frames, done) {
  for (const frameId of frames) {
    const found = await page(frameId, "sections").catch(() => []);
    if (!found.length) continue;
    const { sections } = await server("/sections", { resume: profile.resume, sections: found.map(({ id, label, button }) => ({ id, label, button })) }, true);
    for (const { id, label, count } of sections) {
      const about = { id: `${frameId}:${id}`, label, frameId };
      if (found.find((s) => s.id === id).taken) {
        show("kept", about, "Has entries already, so none were added. Check that they are complete.");
        continue;
      }
      for (let row = 0; row < count && !stopped; row++) {
        $("progress").textContent = `Adding ${label} ${row + 1} of ${count}…`;
        let problem = await page(frameId, "addBlock", id, row, label);
        // An answer can make another field appear or go away, so look a second time.
        for (let round = 0; round < 2 && !problem && !stopped; round++) {
          const fields = (await scan([frameId], done, "block")).filter((f) => f.section === label && f.row === row && !done.has(f.id));
          if (!fields.length) break;
          const answers = await askServer("/answers", fields.map(forServer)); // from the resume, without AI
          for (const [i, answer] of answers.entries()) {
            done.add(fields[i].id);
            if (!fields[i].value && !stopped) await useAnswer(fields[i], answer);
          }
        }
        if (!stopped) problem ||= await page(frameId, "closeBlock");
        if (!problem) for (const item of document.querySelectorAll("#blank li[data-field]")) item.dataset.checked = true;
        if (problem) {
          show("blank", { ...about, label: `${label} ${row + 1}` }, "", [problem, ...(row + 1 < count ? [`${count - row - 1} more in your resume were not added`] : [])]);
          break;
        }
      }
    }
  }
}

async function fillForm() {
  for (const list of ["draft", "blank", "filled", "kept"]) {
    $(list).hidden = true;
    $(list).querySelector("ul").replaceChildren();
  }
  $("allow").hidden = true;
  $("cost").hidden = true;
  forgetDrafts();
  usedFacts.clear();
  sorted.clear();
  $("progress").textContent = "Looking at the form…";
  const frames = await openPage();
  await page(0, "ready", frames.length === 1); // a form in a frame loads by itself
  const steps = (await Promise.all(frames.map((f) => page(f, "step").catch(() => null)))).find(Boolean);
  await openApplication(await page(0, "address"), steps);
  // Only keep the profile ready at OpenAI, which costs extra, if more pages are likely to need it.
  use = { before: 0, questions: 0, drafts: 0, pages: !!steps && steps.now < steps.total };
  pageText = (await savedJob())?.text || await page(0, "posting");
  const limits = await server("/health"); // how many questions the model can take at a time
  await classifyFacts();
  whole = { resume: profile.resume, facts: profile.facts.filter((f) => f.topic && f.value), drafts: savedDrafts, decline: $("decline").checked };
  let fields = await scan(frames);
  if (fields.length < 3) await offerAccess();
  if (!fields.length) throw new Error("No form fields found on this page.");
  $("results").hidden = false;
  watched = frames;
  if ($("learn").checked) for (const frameId of frames) await page(frameId, "watch", true).catch(() => {});

  const done = new Set();
  const used = new Set(); // facts
  const drafts = [];
  const ask = async (batch) => {
    const answers = await askServer("/answers", batch.map(forServer));
    for (const [i, { category, country }] of answers.entries()) sorted.set(batch[i].id, { category, country });
    for (const [i, answer] of answers.entries()) {
      if (stopped) return;
      for (const id of answer.used) used.add(id);
      done.add(batch[i].id);
      if (answer.status === "draft" && !answer.values.length) drafts.push(batch[i]);
      else await useAnswer(batch[i], answer);
    }
  };

  // The resume goes first, because some sites read it and fill in fields themselves.
  const files = fields.filter((f) => f.kind === "file" && !f.value);
  if (files.length && !stopped) {
    $("progress").textContent = "Attaching your resume…";
    await ask(files);
  }
  await fillSections(frames, done);
  if (!stopped) fields = await scan(frames, done);

  // Answers can make new questions appear, so look again a few times.
  for (let round = 0; round < 3 && !stopped; round++) {
    const open = [];
    for (const field of fields.filter((f) => !done.has(f.id))) {
      if (field.value) {
        done.add(field.id);
        show("kept", field, field.value);
      } else open.push(field);
    }
    if (!open.length) break;
    for (let i = 0; i < open.length && !stopped; i += limits.questions) {
      $("progress").textContent = `Answering questions ${i + 1} to ${Math.min(i + limits.questions, open.length)} of ${open.length}…`;
      await ask(open.slice(i, i + limits.questions));
    }
    if (!stopped) fields = await scan(frames, done);
  }
  // Fields that went away, such as the end date of a current job, are not the user's to fill in.
  const here = new Set((await scan(frames, done, false)).map((f) => f.id));
  for (const item of document.querySelectorAll("#blank li[data-field]")) {
    const id = item.dataset.field;
    if (/:\d+$/.test(id) && !here.has(id) && !item.dataset.checked) dropItem("blank", id);
  }

  for (let i = 0; i < drafts.length; i += limits.drafts) {
    const group = drafts.slice(i, i + limits.drafts);
    if (stopped) {
      for (const field of group) show("blank", field, "", ["Stopped before this was drafted"]);
      continue;
    }
    $("progress").textContent = `Drafting answers ${i + 1} to ${i + group.length} of ${drafts.length}…`;
    const answers = await askServer("/draft", group.map(forServer));
    for (const [n, answer] of answers.entries()) await useAnswer(group[n], answer);
  }
  $("progress").textContent = stopped ? "Stopped." : steps && steps.now < steps.total
    ? `Done with step ${steps.now} of ${steps.total}. Review it, go to the next page yourself, and click “Fill this form” there.`
    : "Done. Review the form, then submit it yourself.";
  await noteUse(used).catch(() => {}); // the folder may be out of reach
}

// ---------- The job description ----------
// Some sites do not show it next to the form. It is kept until Chrome closes, for this tab only.

const JOB = `job ${tabId}`;
async function savedJob() {
  const { [JOB]: job } = await chrome.storage.session.get(JOB);
  return job;
}
async function showJob() {
  const job = await savedJob();
  $("job").textContent = job ? `Drafts will fit this job: ${job.title}` : "Is the job described on another page? Open that page and click here first, so that drafts fit the job.";
  $("read-job").textContent = job ? "Read another job" : "Read this job";
  $("forget-job").hidden = !job;
}
$("read-job").onclick = guard(async () => {
  await openPage();
  await page(0, "ready", false);
  const text = await page(0, "posting");
  if (text.length < 200) throw new Error("There is no job description on this page.");
  await chrome.storage.session.set({ [JOB]: { title: text.split("\n")[0].slice(0, 120), text } });
  await showJob();
});
$("forget-job").onclick = guard(async () => { await chrome.storage.session.remove(JOB); await showJob(); });

// The form may be embedded from a job site that the click on the icon does not cover.
async function offerAccess() {
  const origins = [...new Set(await page(0, "embedded"))].map((o) => `${o}/*`);
  if (!origins.length || await chrome.permissions.contains({ origins })) return;
  $("allow").textContent = `Allow access to the form from ${origins.map((o) => new URL(o).host).join(", ")}`;
  $("allow").hidden = false;
  $("allow").onclick = guard(async () => {
    if (await chrome.permissions.request({ origins })) $("fill").click();
  });
}

$("fill").onclick = guard(async () => {
  stopped = false;
  $("fill").disabled = true;
  $("stop").hidden = false;
  try { await fillForm(); } catch (err) {
    $("progress").textContent = stopped ? "Stopped. The model may still be finishing its last answer." : "";
    throw err;
  } finally {
    $("fill").disabled = false;
    $("stop").hidden = true;
  }
});
$("stop").onclick = () => {
  stopped = true;
  $("progress").textContent = "Stopping…";
  pending?.abort();
};

addEventListener("DOMContentLoaded", guard(async () => { await showJob(); await load(); })); // facts.js is ready by then
chrome.storage.local.get({ learn: true, decline: true }).then(({ learn, decline }) => {
  $("learn").checked = learn;
  $("decline").checked = decline;
});
$("decline").onchange = () => chrome.storage.local.set({ decline: $("decline").checked });
server("/health").then(({ provider, models, cached }) => {
  $("provider").textContent = provider === "openai" ? "Your text is sent to OpenAI. Details are under “Your profile”."
    : "Uses an AI model running on your computer.";
  $("privacy").textContent = provider === "openai"
    ? `Your resume, extra facts, form questions and part of the job page are sent to OpenAI (${models.join(", ")}). ` +
      "OpenAI does not train on them unless you opt in, but may keep them for up to 30 days to check for abuse" +
      (cached ? ", and keeps an encrypted form of your profile for up to 24 hours to save cost. " : ". ") +
      "Private facts and self-identification answers, such as gender or disability, are not sent to OpenAI. " +
      "They do go to the ApplyPorter server while a form is filled in, which does not store them."
    : `Your data goes to an AI model running on your computer (${models[0]}).`;
}, (err) => say(err.message));

// The side panel: keeps the profile on the user's device and runs the filling, on click only.
// Which answer goes where is decided by the Python server.
const SERVER = "http://localhost:8000";
const tabId = Number(new URLSearchParams(location.search).get("tab"));
const $ = (id) => document.getElementById(id);

const profile = { resume: null, file: null, facts: [] }; // file: { name, type, data (base64) }
let folder = null; // the chosen folder, or null when session storage is used
let stopped = false;
let pageText = ""; // the job posting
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

// Shows what the current form cost. A local model costs nothing.
const cost = { dollars: 0, tokens_in: 0, tokens_reused: 0 };
function addCost(spent) {
  for (const name of Object.keys(cost)) cost[name] += spent[name];
  $("cost").hidden = !cost.tokens_in;
  $("cost").textContent = `Cost of this form: about ${(cost.dollars * 100).toFixed(3)} cents. ` +
    `${Math.round(100 * cost.tokens_reused / cost.tokens_in)}% of the text was reused at a lower price.`;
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
  for (const part of ["resume", "file"]) {
    const differs = profile[part] && read[part] && toText(profile[part]) !== toText(read[part]);
    if (read[part] && !(differs && part === "resume" && !confirm(
      "The folder already has a different resume.json. OK uses the one in the folder. " +
      "Cancel replaces it with the one shown in the panel."))) profile[part] = read[part];
    else if (profile[part]) await save(part);
  }
  await chrome.storage.session.clear(); // the folder has it now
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
    frames = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] });
  } catch {
    throw new Error("ApplyPorter has no access to this page. Click its icon in the toolbar on this tab, then try again.");
  }
  return frames.map((f) => f.frameId);
}

async function scan(frames) {
  const found = [];
  for (const frameId of frames) {
    // Embedded frames, such as ads and captchas, can go away while the form is filled in.
    const fields = await page(frameId, "scan").catch((err) => { if (!frameId) throw err; });
    for (const field of fields || []) {
      found.push({ ...field, id: `${frameId}:${field.id}`, frameId, inPage: field.id });
    }
  }
  return found;
}

const forServer = ({ id, label, kind, options, required, max_length, field }) =>
  ({ id, label, kind, options, required, max_length, field });

function show(list, field, answer, notes = []) {
  const item = element("li", "");
  item.dataset.field = field.id;
  item.append(element("div", field.label + (field.required ? " *" : ""), "question"));
  if (answer) item.append(element("div", answer, "answer"));
  for (const note of notes) item.append(element("div", note, "hint"));
  const button = (text, action) => {
    const b = element("button", text);
    b.onclick = guard(action);
    item.append(b);
  };
  button("Go to field", () => page(field.frameId, "show", field.inPage));
  if (list === "draft") {
    button("Mark reviewed", () => page(field.frameId, "reviewed", field.inPage));
    button("Clear", () => page(field.frameId, "clear", field.inPage));
  }
  $(list).querySelector("ul").append(item);
  $(list).hidden = false;
}

function dropItem(list, id) {
  document.querySelector(`#${list} li[data-field="${id}"]`)?.remove();
  $(list).hidden = !$(list).querySelector("li");
}

// The page reports a draft that the user edited, cleared or marked as reviewed, and the
// fields that the user filled in.
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.tab?.id !== tabId) return;
  if (message.reviewed) dropItem("draft", `${sender.frameId}:${message.reviewed}`);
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

async function enterDraft(field, answer) {
  if (answer.status === "blank") return show("blank", field, "", [answer.reason]);
  const problem = await page(field.frameId, "draft", field.inPage, answer.values[0]);
  if (problem) show("blank", field, "", [problem, `Draft: ${answer.values[0]}`]);
  else show("draft", field, answer.values[0], [answer.reason, ...answer.sources].filter(Boolean));
}

async function useAnswer(field, answer, whole) {
  if (answer.status === "draft") return enterDraft(field, answer);
  if (answer.status === "blank") return show("blank", field, "", [answer.reason]);
  if (answer.status === "attach") {
    if (!$("attach").checked) return show("blank", field, "", ["You chose not to attach your resume"]);
    if (!profile.file) return show("blank", field, "", ["Choose your resume file in the panel first"]);
    const problem = await page(field.frameId, "attach", field.inPage, profile.file);
    return problem ? show("blank", field, "", [problem]) : show("filled", field, profile.file.name);
  }
  let { values, sources } = answer;
  if (field.kind === "search") {
    // Type the answer, then let Python pick from what the page suggests.
    let options = [];
    for (const text of new Set([values[0], values[0].split(",")[0]])) {
      options = await page(field.frameId, "search", field.inPage, text);
      if (options.length) break;
    }
    let choice = null;
    if (options.length) {
      const reply = await server("/answers", { profile: whole, posting: pageText, spent: cost.dollars,
        fields: [{ ...forServer(field), kind: "choice", options, wanted: values }] });
      addCost(reply.spent);
      [choice] = reply.answers;
    }
    if (choice?.status !== "fill") {
      await page(field.frameId, "clearSearch", field.inPage);
      return show("blank", field, "", [`No suggestion clearly matches “${values[0]}”`]);
    }
    ({ values, sources } = choice);
  }
  const problem = await page(field.frameId, "fill", field.inPage, values);
  if (problem) show("blank", field, "", [problem, `Suggested: ${values.join(", ")}`]);
  else {
    show("filled", field, values.join(", "), sources);
    if (answer.fact) usedFacts.set(field.id, answer.fact);
  }
}

async function fillForm() {
  for (const list of ["draft", "blank", "filled", "kept"]) {
    $(list).hidden = true;
    $(list).querySelector("ul").replaceChildren();
  }
  $("allow").hidden = true;
  Object.assign(cost, { dollars: 0, tokens_in: 0, tokens_reused: 0 });
  $("cost").hidden = true;
  usedFacts.clear();
  sorted.clear();
  $("progress").textContent = "Looking at the form…";
  const frames = await openPage();
  pageText = await page(0, "posting");
  const limits = await server("/health"); // how many questions the model can take at a time
  await classifyFacts();
  const whole = { resume: profile.resume, facts: profile.facts.filter((f) => f.topic && f.value) };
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
    const { answers, spent } = await server("/answers", { profile: whole, fields: batch.map(forServer), posting: pageText, spent: cost.dollars });
    addCost(spent);
    for (const [i, { category, country }] of answers.entries()) sorted.set(batch[i].id, { category, country });
    for (const [i, answer] of answers.entries()) {
      if (stopped) return;
      for (const id of answer.used) used.add(id);
      done.add(batch[i].id);
      if (answer.status === "draft" && !answer.values.length) drafts.push(batch[i]);
      else await useAnswer(batch[i], answer, whole);
    }
  };

  // The resume goes first, because some sites read it and fill in fields themselves.
  const files = fields.filter((f) => f.kind === "file" && !f.value);
  if (files.length && !stopped) {
    $("progress").textContent = "Attaching your resume…";
    await ask(files);
    fields = await scan(frames);
  }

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
    if (!stopped) fields = await scan(frames);
  }

  for (let i = 0; i < drafts.length; i += limits.drafts) {
    const group = drafts.slice(i, i + limits.drafts);
    if (stopped) {
      for (const field of group) show("blank", field, "", ["Stopped before this was drafted"]);
      continue;
    }
    $("progress").textContent = `Drafting answers ${i + 1} to ${i + group.length} of ${drafts.length}…`;
    const { answers, spent } = await server("/draft", { profile: whole, fields: group.map(forServer), posting: pageText, spent: cost.dollars });
    addCost(spent);
    for (const [n, answer] of answers.entries()) await enterDraft(group[n], answer);
  }
  $("progress").textContent = stopped ? "Stopped." : "Done. Review the form, then submit it yourself.";
  await noteUse(used).catch(() => {}); // the folder may be out of reach
}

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

addEventListener("DOMContentLoaded", guard(load)); // facts.js is ready by then
chrome.storage.local.get({ learn: true }).then(({ learn }) => { $("learn").checked = learn; });
server("/health").then(({ provider, models, cached }) => {
  $("provider").textContent = provider === "openai" ? "Your text is sent to OpenAI. Details are under “Your profile”."
    : "Uses an AI model running on your computer.";
  $("privacy").textContent = provider === "openai"
    ? `Your resume, extra facts, form questions and part of the job page are sent to OpenAI (${models.join(", ")}). ` +
      "OpenAI does not train on them unless you opt in, but may keep them for up to 30 days to check for abuse" +
      (cached ? ", and keeps an encrypted form of your profile for up to 24 hours to save cost. " : ". ") +
      "Private facts and self-identification answers, such as gender or disability, are not sent."
    : `Your data goes to an AI model running on your computer (${models[0]}).`;
}, (err) => say(err.message));

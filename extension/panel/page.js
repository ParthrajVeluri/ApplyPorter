// Reaches the scripts of extension/page/ on the job page, which read and fill in the form.

export const tabId = Number(new URLSearchParams(location.search).get("tab"));

const SCRIPTS = ["labels", "dates", "scan", "enter", "sections", "watch", "index"].map((name) => `page/${name}.js`);

// Calls a function of page/index.js in one frame of the page.
export async function page(frameId, name, ...args) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: (n, a) => window.applyPorter[n](...a),
    args: [name, args],
  });
  return result;
}

// Adds the scripts to every frame that does not have them yet. Returns the ids of the frames.
export async function openPage() {
  let frames;
  try {
    frames = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true }, func: () => typeof window.applyPorter === "object" });
    await Promise.all(frames.filter((f) => !f.result).map((f) =>
      chrome.scripting.executeScript({ target: { tabId, frameIds: [f.frameId] }, files: SCRIPTS })
        // Embedded frames, such as ads and captchas, can go away at any time.
        .catch((err) => { if (!f.frameId) throw err; frames = frames.filter((x) => x !== f); })));
  } catch {
    throw new Error("ApplyPorter has no access to this page. Click its icon in the toolbar on this tab, then try again.");
  }
  return frames.map((f) => f.frameId);
}

// Lists the fields in these frames. Each gets an id that is unique in the whole tab.
//   done  ids of fields whose menus need not be opened again
//   open  whether to open menus to see their options: true, false, or "block" for the newest block only
export async function scan(frames, done = new Set(), open = true) {
  const found = [];
  for (const frameId of frames) {
    const known = [...done].filter((id) => id.startsWith(`${frameId}:`)).map((id) => id.slice(id.indexOf(":") + 1));
    const fields = await page(frameId, "scan", open, known).catch((err) => { if (!frameId) throw err; });
    for (const field of fields || []) {
      found.push({ ...field, id: `${frameId}:${field.id}`, frameId, inPage: field.id });
    }
  }
  return found;
}

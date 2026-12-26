// The user's profile, and the folder in which it is saved. Nothing here goes to the server.
// The panel and the portal both use this. docs/data-and-privacy.md describes every file.

// What differs between the two. Each fills it in when it starts, with setUp().
//   session     keeps values until the browser closes: get(names), set(values), remove(names)
//   server      sends a request to the ApplyPorter server
//   say         shows an error                notice  shows something that stays
//   accessLost  Chrome wants the user's permission for the folder again
/** @type {Record<string, any>} */
export const app = { session: null, server: null, say: null, notice: null, accessLost: null };
// Fills in parts of app.
export const setUp = (parts) => Object.assign(app, parts);

// What the app works with. file: { name, type, data (base64) }
/** @type {{ resume: any, file: any, facts: any[] }} */
export const profile = { resume: null, file: null, facts: [] };

// The chosen folder, or null while the browser's storage is used until Chrome closes.
export const disk = {
  /** @type {any} */
  folder: null,

  // A file of the folder or of one inside it, or null if there is none with this name.
  /** @param {string} name @param {any} folder */
  async read(name, folder = disk.folder) {
    try {
      return await (await folder.getFileHandle(name)).getFile();
    } catch (err) {
      if (err.name === "NotFoundError") return null;
      throw err;
    }
  },

  /** @param {string} name @param {any} content @param {any} folder */
  async write(name, content, folder = disk.folder) {
    const writer = await (await folder.getFileHandle(name, { create: true })).createWritable();
    await writer.write(content);
    await writer.close();
  },

  // Runs action() while nobody else changes the folder. The panel and the portal have different
  // addresses, so the browser's own locks do not work between them. A file that one of them holds
  // open does. The browser lets go of it if the page closes or crashes.
  async alone(action) {
    if (!disk.folder) return action();
    const file = await disk.folder.getFileHandle("applyporter.lock", { create: true });
    let held = null;
    for (let tries = 0; !held; tries++) {
      try {
        held = await file.createWritable({ mode: "exclusive" });
      } catch (err) {
        if (err.name !== "NoModificationAllowedError") throw err;
        if (tries > 200) throw new Error("Your folder is in use by another window. Please try again.");
        await new Promise((done) => setTimeout(done, 25 + Math.random() * 25));
      }
    }
    try { return await action(); } finally { await held.abort().catch(() => {}); }
  },
};

// A folder can only be remembered in IndexedDB. No personal content is stored there.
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
// A saved setting: "folder" in use, "user" it belongs to, "folder <user>" for others, or "resume name".
export const recall = (key) => database("readonly", (s) => s.get(key));
// Saves a setting, see recall().
export const remember = (key, value) => database("readwrite", (s) => s.put(value, key));

// Puts the folder of the last user aside and takes out the one of this user. null: nobody, after a
// logout. Only a link to the folder is kept, nothing from it, and no other user is shown it.
// A folder or profile that someone used before they logged in stays in use. inUse: whether there is
// a profile without a folder.
// other: someone else used it before. changed: the profile must be loaded again. aside: the name of
// this user's own folder, if it was not opened.
export const switchUser = (user, inUse = false) => navigator.locks.request("applyporter user", async () => {
  const before = await recall("user") ?? null;
  if (before === user) return { other: false, changed: false, aside: null };
  const folder = await recall("folder") ?? null;
  if (before && folder) await remember(`folder ${before}`, folder);
  const own = user && await recall(`folder ${user}`);
  const stays = !before && (!!folder || inUse);
  if (!stays) await remember("folder", own ?? null);
  if (before) await remember("resume name", null); // the folder has it in applyporter.json
  await remember("user", user);
  const aside = stays && own && !(folder && await own.isSameEntry(folder)) ? own.name : null;
  return { other: !!before && !!user, changed: !!before || !stays && !!own, aside };
});

// How values are written in files.
export const toText = (value) => JSON.stringify(value, null, 2) + "\n";
// The content of a file that was packed with pack().
export const toBytes = (data) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

// Turns a file into { name, type, data }, which can be sent and kept.
export async function pack(file) {
  const url = await new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(file);
  });
  return { name: file.name, type: file.type, data: url.slice(url.indexOf(",") + 1) };
}

// Saves a value as a file among the user's downloads.
export const download = (name, value) => downloadBlob(name, new Blob([toText(value)], { type: "application/json" }));
// The same for something that is a file already.
export function downloadBlob(name, blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

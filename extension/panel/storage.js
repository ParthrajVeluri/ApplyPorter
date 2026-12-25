// The user's profile, and the folder in which it is saved. Nothing here goes to the server.
// docs/data-and-privacy.md describes every file.

// What the panel works with. file: { name, type, data (base64) }
export const profile = { resume: null, file: null, facts: [] };

// The chosen folder, or null while the browser's storage is used until Chrome closes.
export const disk = {
  folder: null,

  // A file of the folder, or null if there is none with this name.
  async read(name) {
    try {
      return await (await disk.folder.getFileHandle(name)).getFile();
    } catch (err) {
      if (err.name === "NotFoundError") return null;
      throw err;
    }
  },

  async write(name, content) {
    const writer = await (await disk.folder.getFileHandle(name, { create: true })).createWritable();
    await writer.write(content);
    await writer.close();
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
// A saved setting: "folder", or "resume name" for the file to attach.
export const recall = (key) => database("readonly", (s) => s.get(key));
// Saves a setting, see recall().
export const remember = (key, value) => database("readwrite", (s) => s.put(value, key));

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
export function download(name, value) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([toText(value)], { type: "application/json" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// The login of the panel, which is the one of the portal: our server keeps it in cookies that go along with
// every request. The panel only asks who is logged in. It works without a login too; only drafts, tailored
// documents and the list of applications need one.
import { server } from "./server.js";
import { notice, show, state } from "./state.js";
import { disk, profile, recall, switchUser } from "./storage.js";

chrome.storage.local.remove("login"); // from when the panel had its own login

// Starts with the address of the portal, or null if nothing needs a login.
export async function setUpLogin(portal) {
  show({ portal });
  await checkLogin();
}

// Asks who is logged in. The user may have logged in or out in the portal meanwhile.
export async function checkLogin() {
  if (!state.portal) return;
  let user;
  try { user = await server("/session"); } catch (err) {
    if (state.user) throw err;
    return; // loginRefused() was called
  }
  show({ user, loggedOut: false });
  // Opens the folder that this user had before, and nothing of a user before them. What they used
  // before they logged in stays open.
  const { resume, facts } = await chrome.storage.session.get(["resume", "facts"]);
  const { other, changed, aside } = await switchUser(user.id, !!resume || !!facts && facts.trim() !== "[]"); // facts are kept as text
  if (aside) notice(`Your folder “${aside}” was not opened, because you are using another profile now. You can choose it under Profile.`);
  if (other) await chrome.storage.session.clear();
  if (changed) location.reload();
}

// The server knows no login. If someone was logged in here before, for example because they logged out in
// the portal, their profile is hidden until they come back or remove it.
export const loginRefused = async () => show({ user: null, loggedOut: !!await recall("user") });

// Whether a logout or a closed browser would lose the profile.
export const unsaved = () => !disk.folder && !!(profile.resume || profile.facts.length);

// Whether the user has an account to which applications can be added.
export const hasAccount = () => !!state.portal;

// Asks before a profile that is only in the browser is removed.
const mayRemove = () => !unsaved() || confirm(
  "Your profile is not saved in a folder and will be removed. Export it first if you want to keep it. Go on?");

// Logs out of the panel and the portal, and clears the profile from the browser.
export async function logOut() {
  if (!mayRemove()) return;
  await server("/session", null, { method: "DELETE" });
  await removeProfile();
}

// Goes on without a login after one has ended, and without the profile of that user.
export async function goOn() {
  if (mayRemove()) await removeProfile();
}

// Clears the profile from the browser. Only a link to the folder is kept, for the next login.
async function removeProfile() {
  await chrome.storage.session.clear();
  await switchUser(null);
  location.reload();
}

// Opens a page of the portal in a new tab.
export const openPortal = (path) => chrome.tabs.create({ url: state.portal + path });

// The login of the panel, which is the one of the portal: our server keeps it in cookies that go along with
// every request. The panel only asks who is logged in.
import { server } from "./server.js";
import { show, state } from "./state.js";
import { disk, profile, switchUser } from "./storage.js";

chrome.storage.local.remove("login"); // from when the panel had its own login

// Starts with the address of the portal, or null if no login is needed.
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
    return; // loginRefused() shows the login
  }
  show({ user, loggedOut: false });
  // Opens the folder that this user had before, and nothing of a user before them.
  const { other, changed } = await switchUser(user.id);
  if (other) await chrome.storage.session.clear();
  if (changed) location.reload();
}

// The server knows no login, for example because the user logged out in the portal.
export const loginRefused = () => show({ user: null, loggedOut: true });

// Whether a logout or a closed browser would lose the profile.
export const unsaved = () => !disk.folder && !!(profile.resume || profile.facts.length);

// Whether the user has an account to which applications can be added.
export const hasAccount = () => !!state.portal;

// Logs out of the panel and the portal, and clears the profile from the browser.
export async function logOut() {
  if (unsaved() && !confirm(
    "Your profile is not saved in a folder and will be removed. Export it first under Profile if you want to keep it. Log out now?")) return;
  await server("/session", null, { method: "DELETE" });
  await removeProfile();
}

// Clears the profile from the browser. Only a link to the folder is kept, for the next login.
export async function removeProfile() {
  await chrome.storage.session.clear();
  await switchUser(null);
  location.reload();
}

// Opens a page of the portal in a new tab.
export const openPortal = (path) => chrome.tabs.create({ url: state.portal + path });

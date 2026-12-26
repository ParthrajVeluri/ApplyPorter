// The login in the panel. Supabase handles it, with the library in vendor/. The panel has its own
// login, apart from the one of the portal, so that logging out of one does not end the other.
import { AuthClient } from "../vendor/supabase-auth.js";
import { $, element, guard } from "./dom.js";
import { disk, switchUser } from "./storage.js";

let auth = null; // stays null if the server needs no login
let portal = "";

// The library keeps the login here. Only the extension can read it.
const storage = {
  getItem: async (key) => (await chrome.storage.local.get(key))[key] ?? null,
  setItem: (key, value) => chrome.storage.local.set({ [key]: value }),
  removeItem: (key) => chrome.storage.local.remove(key),
};

const PROBLEMS = {
  invalid_credentials: "The email or password is not right.",
  email_not_confirmed: "Confirm your email first. We sent you a link when you created your account.",
  over_request_rate_limit: "Too many attempts. Wait a few minutes and try again.",
};

// Throws what went wrong with a login, in plain words.
function check({ error, data }) {
  if (error) throw new Error(PROBLEMS[error.code] || "The login did not work. Please try again.");
  return data;
}

// Starts with what the server says about the login: { url, key, portal }, or null if none is needed.
export async function setUpLogin(details) {
  if (!details || auth) return;
  portal = details.portal;
  const headers = { apikey: details.key };
  auth = new AuthClient({ url: `${details.url}/auth/v1`, headers, storage, storageKey: "login",
    flowType: "pkce", detectSessionInUrl: false, persistSession: true, autoRefreshToken: true });
  $("sign-up").href = `${portal}/signup`;
  $("forgot").href = `${portal}/forgot`;
  $("open-portal").href = portal;
  $("account").hidden = false;
  auth.onAuthStateChange((_, session) => { showLogin(session); if (session) guard(() => useProfileOf(session.user.id))(); });
  const settings = await fetch(`${details.url}/auth/v1/settings`, { headers }).then((r) => r.json()).catch(() => ({}));
  $("google").hidden = !settings.external?.google;
}

// Shows the login instead of the tabs, or the other way round.
function showLogin(session) {
  document.body.classList.toggle("logged-out", !session);
  $("login").hidden = !!session;
  $("account-email").textContent = session?.user.email || "";
}

// Opens the folder that this user had before, and nothing of a user before them.
async function useProfileOf(user) {
  const { other, changed } = await switchUser(user);
  if (other) await chrome.storage.session.clear();
  if (changed) location.reload();
}

// The proof of the login, which goes along with every request to our server.
export async function loginHeader() {
  const session = auth && (await auth.getSession()).data.session;
  return session ? { Authorization: `Bearer ${session.access_token}` } : {};
}

// The server does not accept the login any more, for example because the account was deleted.
export async function loginRefused() {
  await auth?.signOut({ scope: "local" });
}

// Whether the user has an account to which applications can be added.
export const hasAccount = () => !!auth;

// Logs in with the email address and password that were entered.
export async function logIn() {
  check(await auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value }));
  $("password").value = "";
}

// Logs in with Google, in a window that Chrome opens and closes.
export async function logInWithGoogle() {
  const { url } = check(await auth.signInWithOAuth({ provider: "google",
    options: { redirectTo: chrome.identity.getRedirectURL(), skipBrowserRedirect: true } }));
  const reply = await chrome.identity.launchWebAuthFlow({ url, interactive: true }).catch(() => null);
  const code = reply && new URL(reply).searchParams.get("code");
  if (code) check(await auth.exchangeCodeForSession(code));
}

// Logs out, and clears the profile from the browser. Only a link to the folder is kept, for the next login.
export async function logOut() {
  const saved = await chrome.storage.session.get(["resume", "facts"]);
  if (!disk.folder && (saved.resume || saved.facts?.length) && !confirm(
    "Your profile is not saved in a folder and will be removed. Export it first under Profile if you want to keep it. Log out now?")) return;
  await auth.signOut({ scope: "local" });
  await chrome.storage.session.clear();
  await switchUser(null);
  location.reload();
}

// Connects the login form. The browser's own check for an email address is used.
export function setUpLoginForm() {
  $("login-form").onsubmit = (event) => {
    event.preventDefault();
    guard(async () => {
      $("log-in").disabled = true;
      try { await logIn(); } finally { $("log-in").disabled = false; }
    })();
  };
}

// Opens a page of the portal in a new tab.
export const openPortal = (path) => chrome.tabs.create({ url: portal + path });

// Says something with a link to the portal below it.
export function linkToPortal(text, number) {
  const link = element("a", text, "link");
  link.href = `${portal}/?open=${number}`;
  link.target = "_blank";
  return link;
}

// What the panel shows. The scripts of this folder change it with show(), and the views in
// web/src/panel/ draw it again after each change.

/** @type {Record<string, any>} */
export let state = {
  tab: "fill", message: "", notice: "", reconnect: false, // whether Chrome wants a click for the folder
  user: null, loggedOut: false, // loggedOut: the profile here belongs to someone whose login has ended
  portal: null, // its address; stays null if nothing needs a login
  info: null, // what the server says about itself
  profile: null, folder: null, reading: null, notes: [], // null until the profile is loaded
  attach: true, learn: true, decline: true, // the switches
  page: null, step: "", job: null, documents: null, allow: null, // allow: { hosts, action }
  filling: false, waiting: "", progress: "", results: null, warnings: 0, costs: null,
  learned: [], learnProblem: "", submitted: null,
};
const followers = new Set();

// Calls tell() after every change. Returns a function that ends this.
export function follow(tell) {
  followers.add(tell);
  return () => followers.delete(tell);
}

// Changes parts of the state.
export function show(change) {
  state = { ...state, ...change };
  for (const tell of followers) tell();
}

// Shows the tab "fill", "profile" or "settings".
export const openTab = (tab) => show({ tab });
// Shows an error until the next click on a button. An empty text hides it.
export const say = (message) => show({ message });
// Shows something that the user should not miss. Unlike say(), it stays.
export const notice = (text) => show({ notice: text });

// Wraps a click handler, so that the user sees what went wrong, if anything.
export const guard = (action) => async (...args) => {
  say("");
  try { await action(...args); } catch (err) {
    if (err.name !== "AbortError") say(err.message); // AbortError: the user closed a file dialog, or clicked Stop
  }
};

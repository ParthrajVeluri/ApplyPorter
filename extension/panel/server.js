// Talks to the ApplyPorter server, which decides every answer. docs/api.md lists its addresses.
import { SERVER } from "../config.js";
import { loginRefused } from "./account.js";
import { show } from "./state.js";

// "dev" shows costs and technical details. The server says which mode it is in; until then, what it
// said last time counts, and prod if it was never asked.
let mode = "prod";
const known = chrome.storage.local.get({ mode }).then((saved) => { mode = saved.mode; });
// Whether to show costs and technical details.
export const inDevMode = () => mode === "dev";

let pending = null; // cancels the request that the Stop button should end
// Ends the request that is waiting for the AI.
export const cancelRequest = () => pending?.abort();

// The time that the AI has been busy, below the progress bar.
const showWaiting = (text) => show({ waiting: text && `Waiting for the AI: ${text}` });

// Calls show() every second with how long it takes. Returns a function that ends this.
function countSeconds(show) {
  const start = Date.now();
  let hint = "";
  let check = 5; // the next second at which to ask the server
  const tick = setInterval(async () => {
    const seconds = Math.round((Date.now() - start) / 1000);
    show(`${seconds} s. ${hint}`);
    if (seconds < check) return;
    check = seconds + 10;
    const { on_gpu: share } = await server("/health").catch(() => ({})); // only known in dev mode, with Ollama
    hint = typeof share === "number" && share < 0.5
      ? "It is running mostly on the processor instead of the graphics card, which is many times " +
        "slower. Close programs that use the graphics card, then restart server.py." : "";
  }, 1000);
  return () => { clearInterval(tick); show(""); };
}

// Sends a request and returns the reply. Without a body it only reads.
//   quiet    runs in the background, without the waiting time or the Stop button
//   waiting  shows the waiting time somewhere else
//   method   instead of GET without a body, and POST with one
export async function server(path, body, { quiet = !body, waiting = showWaiting, method = body ? "POST" : "GET" } = {}) {
  await known;
  let response;
  const done = quiet ? () => {} : countSeconds(waiting);
  const cancel = new AbortController();
  if (!quiet) pending = cancel;
  try {
    response = await fetch(SERVER + path, { method, signal: cancel.signal, credentials: "include", // the cookies of the login
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error(inDevMode() ? "The ApplyPorter server is not running. Start it with: .venv/bin/python server.py"
      : "ApplyPorter cannot be reached right now. Please try again later.");
  } finally { done(); }
  if (response.status === 401) loginRefused(); // the login is shown again
  if (response.status === 204) return null;
  const reply = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(reply.error || `The server had a problem (${response.status})`);
  return reply;
}

// What the server says about itself: its mode, who gets the user's text, and how much fits in a request.
export async function serverInfo() {
  const info = await server("/health");
  mode = info.mode;
  chrome.storage.local.set({ mode });
  show({ info });
  return info;
}

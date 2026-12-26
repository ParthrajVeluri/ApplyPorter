// Counts what this page of the application has used, because the server keeps nothing. The count goes
// along with every request, so that the server can keep to its limit. Costs are shown in dev mode only.
import { show } from "./state.js";

const NOTHING = { before: 0, questions: 0, drafts: 0 };
export let use = { ...NOTHING, pages: false }; // of this page

let application = null; // { key, page, pages: { address or step: dollars } }
let total = null; // of this page: { calls, tokens_in, tokens_reused, tokens_out }

// Workday and others keep one address for a job and add the steps after "/apply".
function applicationKey(address, step) {
  const { origin, pathname } = new URL(address);
  const [job, apply] = pathname.split(/\/apply(?=\/|$)/);
  return origin + (apply !== undefined ? job : step ? "" : pathname);
}

// Starts counting for a page. step: { now, total } if the page says so.
export async function startCounting(address, step) {
  const key = applicationKey(address, step);
  const { applications = {} } = await chrome.storage.session.get("applications"); // amounts only
  application = applications[key] || { key, pages: {} };
  application.page = step ? `step ${step.now}` : address.split("#")[0];
  total = { calls: 0, tokens_in: 0, tokens_reused: 0, tokens_out: 0 };
  // Keeping the profile ready at OpenAI costs extra, so only if more pages are likely to need it.
  use = { ...NOTHING, pages: !!step && step.now < step.total };
}

// The count for one draft that the user asked for. It gets a limit of its own.
export const separateUse = () => ({ ...NOTHING, pages: true });

const cents = (dollars) => `${(dollars * 100).toFixed(3)} cents`;

// Adds what a reply says it used.
export async function count({ page, spent }, separate) {
  if (!separate) use = { ...use, ...page };
  if (!spent) return; // prod mode
  const { pages, page: name, key } = application;
  pages[name] = (pages[name] || 0) + spent.dollars;
  const { applications = {} } = await chrome.storage.session.get("applications");
  await chrome.storage.session.set({ applications: { ...applications, [key]: application } });
  for (const part in total) total[part] += spent[part];
  showCosts(separate ? null : spent.limit);
}

// Shows what this page and the whole application have cost. limit: that of the page, in dollars.
function showCosts(limit) {
  const all = Object.values(application.pages);
  const more = all.length > 1 || all[0] !== use.before;
  const cost = (use.before ? `This page cost about ${cents(use.before)}${limit ? ` (limit ${cents(limit)})` : ""}.`
    : "This page needed no AI, so it cost nothing.") +
    (more ? ` This application so far: ${cents(all.reduce((a, b) => a + b, 0))}.` : "");
  show({ costs: { cost, usage: `${total.calls} calls, ${total.tokens_in} tokens in (${total.tokens_reused} reused), ${total.tokens_out} out` } });
}

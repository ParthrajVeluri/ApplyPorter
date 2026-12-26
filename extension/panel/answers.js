// Asks the server for answers to fields, with what it needs to know about the user and the page.
import { count, use } from "./costs.js";
import { keepNumbers, numbers } from "./facts.js";
import { server } from "./server.js";

// Set at every click on Fill. profile: { resume, facts, drafts, decline }, posting: text about the job
export const context = { profile: null, posting: "" };

// The parts of a field that the server knows.
export const forServer = ({ id, label, kind, options, required, max_length, field, autocomplete, group, section, row, wanted }) =>
  ({ id, label, kind, options, required, max_length, field, autocomplete, group, section, row, wanted });

// path: "/answers" or "/draft". used: the count of the page, or a separate one.
export async function askServer(path, fields, used = use) {
  const separate = used !== use;
  const reply = await server(path, { profile: context.profile, fields: fields.map(forServer), posting: context.posting, page: used, numbers });
  await count(reply, separate);
  await keepNumbers(reply.numbers);
  return reply.answers;
}

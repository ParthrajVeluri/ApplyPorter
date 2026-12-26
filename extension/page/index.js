// What the panel can ask of the job page: it calls these functions by name.
//
// The scripts are added only after the user clicks "Fill this form" or "Read this job". They decide
// nothing, never click a button that submits or goes to the next page, and block submission while
// they work. The only buttons they click are answers, "Add" for a new block, and "Save" inside one.

// Which step of the application this page is, as { now, total }, or null if it does not say.
function step() {
  const now = document.querySelector("[data-automation-id=progressBarActiveStep], [aria-current=step]");
  if (!now) return null;
  const all = document.querySelectorAll("[data-automation-id^=progressBar][data-automation-id$=Step]");
  const steps = all.length > 1 ? [...all] : [...(now.closest("ol, ul")?.children || [])];
  const at = steps.findIndex((s) => s.contains(now) || now.contains(s));
  return at < 0 || steps.length < 2 ? null : { now: at + 1, total: steps.length };
}

// The company and title of the job, if the page has them in the form that search engines read.
function job() {
  const found = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { found.push(JSON.parse(script.textContent)); } catch { /* not every site writes it correctly */ }
  }
  const job = found.flat().flatMap((x) => x?.["@graph"] || x).find((x) => [x?.["@type"]].flat().includes("JobPosting"));
  const clean = (text) => typeof text === "string" ? text.trim().slice(0, 200) : "";
  const company = clean(job?.hiringOrganization?.name || job?.hiringOrganization);
  const title = clean(job?.title);
  return { ...(company && { company }), ...(title && { title }) };
}

// Pages that load slowly show their fields later.
const ready = (form) => until(() => ![...document.querySelectorAll("[aria-busy=true]")].some(visible) &&
  (!form || controlsIn(document).length), 5000);

window.applyPorter = {
  watch,
  scan: (open, done) => withoutSubmitting(() => scan(open ?? true, done ?? [])),
  address: () => location.href,
  job,
  fill: (id, values) => withoutSubmitting(() => { touched.delete(id); return enter(id, values); }),
  attach: (id, file) => withoutSubmitting(() => attach(id, file)),
  search: (id, text) => withoutSubmitting(() => search(id, text)),
  clearSearch: (id) => withoutSubmitting(() => clearSearch(id)),
  draft: async (id, text, state) => {
    touched.delete(id);
    const problem = await withoutSubmitting(() => enter(id, [text]));
    if (!problem) markDraft(id, state);
    return problem;
  },
  markDraft,
  sections: findSections,
  addBlock: (id, row, name) => withoutSubmitting(() => addBlock(id, row, name)),
  closeBlock: () => withoutSubmitting(closeBlock),
  step,
  ready,
  reviewed,
  clear: (id) => withoutSubmitting(async () => {
    touched.delete(id);
    setValue(fields.get(id).el, "");
    reviewed(id);
  }),
  show: (id) => {
    const { el } = fields.get(id);
    const target = visible(el) ? el : el.labels?.[0] || el.parentElement;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    el.focus({ preventScroll: true });
  },
  // The job posting, without the form and what is typed in it.
  posting: () => {
    let text = document.body.innerText;
    for (const form of document.forms) text = text.replace(form.innerText, "");
    return `${document.title}\n${text}`.slice(0, 12000);
  },
  // Forms embedded from another site, which need the user's permission.
  embedded: () => [...document.querySelectorAll("iframe")]
    .filter((f) => visible(f) && f.clientHeight > 200 && f.clientWidth > 200 && /^https:/.test(f.src))
    .map((f) => new URL(f.src).origin).filter((o) => o !== location.origin),
};

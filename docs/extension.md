# Extension

A Chrome extension (Manifest V3). Chrome loads the scripts as they are. Only the views of the side panel, which use
React, are built first, with `npm --prefix web run extension`. The result, `extension/build/`, is not in git.

| File | What it does |
|---|---|
| `manifest.json` | Name, permissions and icons |
| [background.js](../extension/background.js) | Opens the panel when the user clicks the icon. That click also gives access to the tab. Passes the job to the portal, and the finished documents back |
| [config.js](../extension/config.js) | The address of the server |

## The panel: `extension/panel/`

The scripts here do the work and keep what the panel shows in `state.js`. The views in `web/src/panel/` draw it,
and say what each button does. Start with `main.js`.

| Script | What it does |
|---|---|
| [main.js](../extension/panel/main.js) | Starts the panel. Receives messages from the page |
| [filling.js](../extension/panel/filling.js) | Fills in a page, step by step |
| [answers.js](../extension/panel/answers.js) | Asks the server for answers |
| [page.js](../extension/panel/page.js) | Adds the page scripts and calls their functions |
| [results.js](../extension/panel/results.js) | The lists: drafts, left for you, filled in, already filled in |
| [drafts.js](../extension/panel/drafts.js) | Shows drafts with their warnings, and keeps reviewed ones |
| [profile.js](../extension/panel/profile.js) | The resume and the folder, as the panel shows them |
| [facts.js](../extension/panel/facts.js) | Connects `shared/facts.js` to the panel |
| [learning.js](../extension/panel/learning.js) | Saves what the user filled in, and asks when it is unclear |
| [job.js](../extension/panel/job.js) | The job's name, and a description from another page |
| [account.js](../extension/panel/account.js) | Asks the server who is logged in, opens the portal to log in, logs out, and goes on without a login |
| [tailor.js](../extension/panel/tailor.js) | "Tailor resume": opens the portal with the job, and keeps the documents for this tab |
| [submitted.js](../extension/panel/submitted.js) | "I submitted this": adds the job to the list of applications, only after that click |
| [storage.js](../extension/panel/storage.js) | Connects `shared/files.js` to the panel |
| [shared/files.js](../extension/shared/files.js) | The profile in memory, and files in the folder. The portal uses `shared/` too |
| [shared/facts.js](../extension/shared/facts.js) | Reads and changes `facts.json` safely |
| [shared/resume.js](../extension/shared/resume.js) | Loads and saves the resume |
| [costs.js](../extension/panel/costs.js) | Counts what a page has used. Shows costs in dev mode |
| [server.js](../extension/panel/server.js) | Sends requests to the server |
| [state.js](../extension/panel/state.js) | What the panel shows now. `show()` changes it, and the views follow |

| View | What it shows |
|---|---|
| [panel.tsx](../web/src/panel/panel.tsx) | The three tabs and messages, or the login after one has ended |
| [fill.tsx](../web/src/panel/fill.tsx) | The tab Fill, with [results.tsx](../web/src/panel/results.tsx) (what happened to each field), [learned.tsx](../web/src/panel/learned.tsx) (learned answers) and [submitted.tsx](../web/src/panel/submitted.tsx) ("I submitted this") |
| [profile.tsx](../web/src/panel/profile.tsx) | The tab Profile, with [facts.tsx](../web/src/panel/facts.tsx): the list of facts, the "Private" boxes, and tidying up |
| [settings.tsx](../web/src/panel/settings.tsx) | The tab Settings |
| [parts.tsx](../web/src/panel/parts.tsx) | Buttons, cards and rows that the views share |

The build leaves the scripts out of its result, so the views and the scripts use the same functions and the same
state, and a change to a script needs no build.

**The look.** The panel uses the components, colours and font of the portal ([index.css](../web/src/index.css)), with a few
additions in `web/src/panel/panel.css`. The build puts the font, [Geist](https://github.com/vercel/geist-font), into
`extension/build/` with its licence. Nothing is loaded from the internet.

**Changing facts.** Always use `changeFacts()` in `facts.js`. It lets one window write at a time, also between the
panel and the portal, reads the file again before changing it, checks what was written, and keeps a backup.

## The job page: `extension/page/`

These scripts are added to the page only after a click. They share their functions with each other, and the
page's own scripts cannot see them. The panel calls the functions that `index.js` lists.

| Script | What it does |
|---|---|
| [labels.js](../extension/page/labels.js) | Finds the text that belongs to a field |
| [scan.js](../extension/page/scan.js) | Lists all fields with their kind and options |
| [dates.js](../extension/page/dates.js) | Everything about date fields |
| [enter.js](../extension/page/enter.js) | Enters answers and attaches the resume |
| [sections.js](../extension/page/sections.js) | Adds blocks, such as one for each job |
| [watch.js](../extension/page/watch.js) | Outlines drafts, and notices what the user fills in |
| [index.js](../extension/page/index.js) | What the panel can call |

### How fields are found

`scan()` looks for radios, checkboxes and Yes/No buttons first, then dates, then everything else. Invisible
fields are skipped, as they are traps for bots or not needed yet. Dropdowns are opened briefly, because many
sites create their options only then.

A field's question is the first that exists: its label, the text it points to, or the smallest block of text
around it that holds no other question.

### How answers are entered

Like a person would: focus, value, change, leave. Then the script checks what the page shows. If the page
refused or changed it, the panel says so.

### How dates are entered

The server gives `2027-02-01`, `2027-02` or `2027`. `dates.js` finds out what the page wants:

| The page has | What happens |
|---|---|
| Boxes or dropdowns for day, month and year | Each part is entered. If the value does not stay, keys are pressed instead (Workday) |
| One box with a format or an example | The date is written in that format |
| Only a calendar | It is opened and clicked through |
| No sign whether day or month comes first | The field stays blank. It never guesses |

### How blocks are added

`findSections()` looks for "Add" buttons and the heading above each. The server says how many blocks each needs.
Nothing is added to a section that has entries already. A block that needs saving is saved before the next one.

**The login** is only needed for drafts, tailored documents and the list of applications. It is the one of the portal: see [how the login works](portal.md#how-the-login-works).

**The id of the extension** is `gmoaihgocnjhjfkmnlhehogfiinihlla`. It comes from `key` in `manifest.json`. The portal and
`extensions` in `applyporter.config` need it.

## Changing the server's address

Change it in `config.js` and in `host_permissions` in `manifest.json`. Add the host to `hosts` in
`applyporter.config`. If the portal moves, change its address under `externally_connectable` in `manifest.json` too.

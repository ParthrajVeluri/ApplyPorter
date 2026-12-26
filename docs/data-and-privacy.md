# Data and privacy

## What is where

| Data | Place |
|---|---|
| Resume, facts, reviewed drafts, reference files, knowledge base, tailored resumes and cover letters | A folder on the user's device. Without a folder: in the browser, until Chrome closes (extension) or the tab closes (portal) |
| Which folder it is, and the name of the resume file | Chrome's database (IndexedDB). It is kept for each user id, also after a logout, and shown to that user only. Without a login, it is shown to everyone who uses this browser |
| "Learn from my answers", "Prefer not to answer", the last known mode | Chrome's settings for the extension |
| A job description that the user saved or tailored a resume for, the documents to attach to a form, and costs in dev mode | The browser, until Chrome closes (extension) or the tab closes (portal) |
| The login of the portal and the extension | Two cookies in the browser, until the user logs out |
| Email address and password (as a hash) | Supabase |
| Applications: company, job title, link, date, status, who added it, and when the status changed | Supabase |
| On our own server | Nothing. Uploaded files are deleted right after reading. Logs have addresses and places in the code only |

Resumes, facts, answers, drafts, cover letters and job descriptions never go into the database. The database itself makes sure that
users reach only their own applications. Deleting the account deletes everything in it.

Logging out of the panel or the portal clears the profile from there. Files in the folder stay. A link to the folder, with nothing from it, is
kept for the next login of the same user. Chrome may ask for permission before it opens again. Deleting the account in
the portal removes the portal's link.

## What goes to OpenAI

The resume, facts that are not private, the form's questions and options, and part of the job page. The panel says
so on every tab, with details under **Settings**. After a click on **Update knowledge base**, also the text
of new and changed reference files, and for a tailored resume the parts of the knowledge base that fit the job. The portal says so
before the click. It makes no difference whether the user is logged in.

OpenAI does not train on this unless the account opts in. It may keep it for up to 30 days to check for abuse. If
more pages are likely to follow, it keeps an encrypted form of the profile for up to 24 hours. Never tell users
that their data stays on their device.

**What never goes to OpenAI or Ollama:** private facts, and answers to self-identification questions such as
gender, ethnicity, disability and veteran status. The AI may only say what such a question and its options mean.
Reference files are free text, so Python can only leave out the private lines and table cells that it recognizes, such as
"Gender: ..." or "Password: ...". The portal says that not every one is found.
Private facts do go to the ApplyPorter server, which uses them and forgets them. The portal does not send them when it tailors a resume.

**What is never saved as a fact:** passwords, payment details, identity numbers, signatures and consent.

## The files in the user's folder

| File | What it holds |
|---|---|
| The resume, under its own name | The original, to attach to forms |
| `resume.json` | What was read from it. The user may correct it |
| `facts.json` | The facts, see below |
| `facts.backup.json` | The last good version of `facts.json` |
| `facts.damaged-<time>.json` | A version that could not be read. It is set aside, never overwritten |
| `facts.numbers.json` | Results of `similar.py` for the facts. Can be deleted |
| `applyporter.json` | The name of the original resume, so that the extension and the portal use the same one |
| `applyporter.lock` | Always empty. While one of them changes `facts.json`, it holds this file open and the other one waits |
| `reference/` | Any other files about the user's work: PDF, Word, notes, tables and so on. `notes.txt` is what the user types in the portal. An older `reference.txt` is moved there |
| `knowledge.json` | The knowledge base, see below |
| `knowledge.damaged-<time>.json` | One that could not be read |
| `documents/` | For each tailored resume: `<name>.json` with every change, and the PDF and Word files that were saved |
| `drafts.json` | Reviewed drafts that name no company or job |
| `drafts.damaged-<time>.json` | Drafts that could not be read |

## A fact in `facts.json`

Only `topic` and `value` are needed, so the file can be written by hand. Unknown parts are kept.

```json
[{ "topic": "Notice period", "value": "Two weeks", "private": false }]
```

| Part | Meaning |
|---|---|
| `topic`, `value` | What it is about, and the answer |
| `private` | `true`: never sent to AI, and used only for the same question. Missing: treated as private until it is checked |
| `maybe_private` | It resembles self-identification, so the user is asked before it becomes public |
| `kind` | The kind of self-identification, such as `gender`. Always private |
| `labels` | For self-identification: what the answer means, such as `woman` |
| `values` | The separate answers, if there are several |
| `questions` | Exact questions that it answers |
| `field` | `name`, `email` or `tel` if it answers such a field |
| `source` | `typed` or `learned`. Learned facts update by themselves; typed ones only if the user agrees |
| `id`, `updated`, `previous`, `last_used` | To recognize it, undo changes, and find facts that are not used any more |

Only the user can make a private fact public, by unticking its box.

## The knowledge base in `knowledge.json`

Tailored resumes and cover letters can use it. Filling in forms does not.

| Part | Meaning |
|---|---|
| `files` | For each file: its fingerprint, size and date, to notice changes, and what was read from it |
| `corrections` | What the user changed or left out. Kept apart, so that reading a file again does not undo it |
| `entries` | All files together: jobs, projects, courses and so on, each with its statements and where they are from |
| `other` | Statements that belong to no entry |

Only new and changed files are read again. If files disagree, the resume counts first, then the newest file. When a file is
gone, the next update takes out what it said.

## Files that must never be committed

`.env`, `Resume.pdf`, `Resume_latex.tex`, `resume.json`, `facts*.json`, `drafts.json`, `reference/`,
`knowledge.json` and `tests/resumes/scanned.pdf` hold personal details or keys. They are in `.gitignore`, and so are copies of real
pages.

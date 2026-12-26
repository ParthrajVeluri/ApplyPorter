# Data and privacy

## What is where

| Data | Place |
|---|---|
| Resume, facts, reviewed drafts | A folder on the user's device. Without a folder: in the browser, until Chrome closes (extension) or the tab closes (portal) |
| Which folder it is, and the name of the resume file | Chrome's database (IndexedDB). It is kept for each user id, also after a logout, and shown to that user only |
| "Learn from my answers", "Prefer not to answer", the last known mode | Chrome's settings for the extension |
| A job description that the user saved, and costs in dev mode | The browser, until Chrome closes |
| The login of the panel | Chrome's storage for the extension, until the user logs out |
| The login of the portal | The browser's storage for the portal, until the user logs out |
| Email address and password (as a hash) | Supabase |
| Applications: company, job title, link, date, status, who added it, and when the status changed | Supabase |
| On our own server | Nothing. Uploaded resumes are deleted right after reading. Logs have addresses and places in the code only |

Resumes, facts, answers, drafts and job descriptions never go into the database. The database itself makes sure that
users reach only their own applications. Deleting the account deletes everything in it.

Logging out of the panel or the portal clears the profile from there. Files in the folder stay. A link to the folder, with nothing from it, is
kept for the next login of the same user. Chrome may ask for permission before it opens again. Deleting the account in
the portal removes the portal's link.

## What goes to OpenAI

The resume, facts that are not private, the form's questions and options, and part of the job page. The panel says
so on every tab, with details under **Settings**.

OpenAI does not train on this unless the account opts in. It may keep it for up to 30 days to check for abuse. If
more pages are likely to follow, it keeps an encrypted form of the profile for up to 24 hours. Never tell users
that their data stays on their device.

**What never goes to OpenAI or Ollama:** private facts, and answers to self-identification questions such as
gender, ethnicity, disability and veteran status. The AI may only say what such a question and its options mean.
Private facts do go to the ApplyPorter server, which uses them and forgets them.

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

## Files that must never be committed

`.env`, `Resume.pdf`, `Resume_latex.tex`, `resume.json`, `facts*.json`, `drafts.json` and
`tests/resumes/scanned.pdf` hold personal details or keys. They are in `.gitignore`, and so are copies of real
pages.

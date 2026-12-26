# Server addresses

The extension sends JSON and gets JSON back. The exact shapes are in [server.py](../server.py) and
[form.py](../backend/filling/form.py). The server keeps nothing between requests, except the list of applications
in the database.

**Who may ask.** Only a host from `hosts`, and, except for GET, only a Chrome extension from `extensions` or the
`portal` (see [settings](settings.md)). Others get error 403. Filling in a form works without a login.
These need one: `/draft`, `/tailor`, `/letter`, `/score`, `/check-file`, `/knowledge/…`, `/applications` and `/account`. It
comes in two cookies (see [how the login works](portal.md#how-the-login-works)). Without it, the reply is 401.

**Errors.** A problem the user should know about gives status 422 and `{"error": "..."}`. A crash gives 500 with
a general message.

| Address | What goes in | What comes back | AI |
|---|---|---|---|
| `GET /health` | Nothing | `mode`, `provider`, `cached`, `login` (where to log in, or nothing if a developer switched the login off), and how many `questions` and `drafts` fit in one request | No |
| `POST /resume` | `name`, `data` (the file as base64) | `resume`, `invented` (values not found in the file), `missing` (text not used) | Yes |
| `POST /answers` | `profile`, `fields`, `posting`, `page`, `numbers` | `answers`, `page`, `numbers`. Without a login, no new drafts: open questions stay blank with `may_draft` | If needed |
| `POST /draft` | The same | The same, with drafts | Yes |
| `POST /sections` | `resume`, `sections` (`id`, `label`, `button`) | How many blocks to add to each section | No |
| `POST /general` | `profile`, `question`, `text`, `posting` | `general`: whether a reviewed draft names no job or company | No |
| `POST /asks-for-letter` | `fields` | `letter`: whether one of them is for a cover letter | No |
| `POST /tailor` | `profile`, `job` (`company`, `title`), `posting`, `entries` and `other` (the knowledge base), `letter` (whether to write one), `before` (`title`, `terms` and `conditions` of an earlier one for the same job, so that they are not looked for again) | The tailored resume, see below | Yes |
| `POST /letter` | The same without `letter`, and `why` (the user's own reason for this job) | `letter`: a new cover letter | Yes |
| `POST /score` | `terms`, `points` (statements, titles), `rest` (skills) | `score` from 0 to 1, and `found`: where each term stands | No |
| `POST /check-file` | `name`, `data` (a finished resume), `values` (names, dates and so on) | `lost`: values that a program does not find in the file | No |
| `POST /knowledge/read` | `name`, `data` (one reference file), `person` (the user's name) | `entries`, `other`, `private` (lines that AI did not get), `unread` (whether the end was left out) | Yes |
| `POST /knowledge/join` | `files` (what was read from each), `corrections` by the user | `entries`, `other` of all files together | No |
| `POST /learn` | `facts`, `observations` (what the user filled in), `numbers` | `changes` to propose, `numbers` | No |
| `POST /classify` | `topics` (fact id → topic, never the answer) | For each: `private`, `kind`, `maybe_private` | No |
| `POST /tidy` | `facts` without their answers, `numbers` | `similar` pairs and `unused` ids, `numbers` | No |

## The login

`POST` is only for the portal. None of these replies has a token in it.

| Address | What goes in | What comes back |
|---|---|---|
| `GET /session` | Nothing | `id` and `email` of the user, or 401 |
| `POST /session` | `access_token`, `refresh_token`: what Supabase gave the portal | `id` and `email`, and the cookies |
| `DELETE /session` | Nothing | Nothing. The login has ended, for the portal and the extension |

## The list of applications

Used by the portal, and `POST` also by the extension. Nobody can reach the applications of someone else: the reply is
then the same as for one that does not exist, 404. These never use AI.

| Address | What goes in | What comes back |
|---|---|---|
| `GET /applications` | Nothing | All applications of the user, the latest first |
| `POST /applications` | `company`, `title`, `link`, `applied_on`, `source`, `again` | `added`, or `same_link` if there is one with the same link. `again` adds it anyway |
| `PATCH /applications/{number}` | What to change | The application |
| `DELETE /applications/{number}` | Nothing | Nothing |
| `GET /applications/{number}/history` | Nothing | When the status changed, and by whom |
| `GET /applications.csv` | Nothing | A file for spreadsheets |
| `DELETE /account` | Nothing | Nothing. The login and all applications are gone |

## Parts that need an explanation

- **`profile`** is `resume`, `facts`, `drafts` (reviewed ones) and `decline` (whether to choose "I don't want to
  answer").
- **`page`** is what this page of the application has used: `before` (dollars), `questions` and `drafts`. The
  extension sends back what it got, so that the server can keep to the limit. It adds `pages`: whether more
  pages are likely to follow.
- **`numbers`** are the results of `similar.py` for the user's facts. The extension keeps them, so that long
  lists stay fast.
- **An answer** has a `status`: `fill`, `attach` (the resume), `draft` or `blank`. `sources` says where it comes
  from, `reason` why it is blank, and `sentences` holds the warnings for a draft.

- **A tailored resume** has `entries` (jobs, projects, schools) in the order of the page, each with `points`. A point has its
  `sources`, a `note` if the user should check something, `impact` (the kind of result it has: `result`, `purpose`, `scale` or `none`), `follows` (terms that no line names), `rank` (0 is the most useful),
  `on` (whether it is on the page), `own` (the user's own words) and `unsure` (no file says that it belongs to this entry).
  `terms` is what the job asks for, each `shown`, `follows` or `missing`. `conditions` are demands that no wording can change.
  `letter` is a list of sentences like those of a draft.
- **`profile`** can also have `letter`, the cover letter that the user reviewed for this job. An answer with status
  `attach` and the value `letter` means that file.

## Dev and prod mode

| | dev | prod |
|---|---|---|
| `GET /health` | Also `models` and `on_gpu` | Not there |
| `/resume`, `/answers`, `/draft`, `/tailor`, `/letter`, `/knowledge/read` | Also `spent`: dollars, limit and tokens | Not there |
| Errors | The exact problem | A plain sentence. The server's log says where in the code it happened, without any text of the user |
| `GET /`, `GET /pages/...`, `<site>.localhost` | Test pages and copies of real pages | Do not exist |

`page` is in the replies in both modes, because the limit needs it. The panel does not show it in prod mode, but
someone who looks at the network traffic could see it.

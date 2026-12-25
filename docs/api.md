# Server addresses

The extension sends JSON and gets JSON back. The exact shapes are in [server.py](../server.py) and
[form.py](../backend/filling/form.py). The server keeps nothing between requests.

**Who may ask.** Only a host from `hosts`, and for POST only a Chrome extension from `extensions` (see
[settings](settings.md)). Others get error 403.

**Errors.** A problem the user should know about gives status 422 and `{"error": "..."}`. A crash gives 500 with
a general message.

| Address | What goes in | What comes back | AI |
|---|---|---|---|
| `GET /health` | Nothing | `mode`, `provider`, `cached`, and how many `questions` and `drafts` fit in one request | No |
| `POST /resume` | `name`, `data` (the file as base64) | `resume`, `invented` (values not found in the file), `missing` (text not used) | Yes |
| `POST /answers` | `profile`, `fields`, `posting`, `page`, `numbers` | `answers`, `page`, `numbers` | If needed |
| `POST /draft` | The same | The same, with drafts | Yes |
| `POST /sections` | `resume`, `sections` (`id`, `label`, `button`) | How many blocks to add to each section | No |
| `POST /general` | `profile`, `question`, `text`, `posting` | `general`: whether a reviewed draft names no job or company | No |
| `POST /learn` | `facts`, `observations` (what the user filled in), `numbers` | `changes` to propose, `numbers` | No |
| `POST /classify` | `topics` (fact id → topic, never the answer) | For each: `private`, `kind`, `maybe_private` | No |
| `POST /tidy` | `facts` without their answers, `numbers` | `similar` pairs and `unused` ids, `numbers` | No |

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

## Dev and prod mode

| | dev | prod |
|---|---|---|
| `GET /health` | Also `models` and `on_gpu` | Not there |
| `/resume`, `/answers`, `/draft` | Also `spent`: dollars, limit and tokens | Not there |
| Errors | The exact problem | A plain sentence. The server's log says where in the code it happened, without any text of the user |
| `GET /`, `GET /pages/...`, `<site>.localhost` | Test pages and copies of real pages | Do not exist |

`page` is in the replies in both modes, because the limit needs it. The panel does not show it in prod mode, but
someone who looks at the network traffic could see it.

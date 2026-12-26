# Settings

All settings are in [applyporter.config](../applyporter.config). Restart the server after a change. A setting
that is missing gets its default. A mistake in the file stops the server with a message.

Another file can be used by setting `APPLYPORTER_CONFIG` to its path. The tests do this.

## `[app]`

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `mode` | `dev`, `prod` | `prod` | See below |

| | dev | prod |
|---|---|---|
| Costs, limits, tokens, model name | In the "Developer" parts of the panel | Not shown and not sent |
| Error messages | Exact | Plain |
| Test pages at `http://localhost:8000/` | Yes | No |
| Empty `extensions` | Fine | Warning when the server starts |

In both modes, the panel says that text goes to OpenAI, that ApplyPorter never submits, why a field is blank,
and which sentences may be made up. The cost limits always apply.

## `[model]`

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `provider` | `openai`, `ollama` | `openai` | Who runs the AI model. Ollama is only for development |

## `[openai]`

The model is always `gpt-6-luna`. It is set in the code, not here.

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `max_cents` | Number | `0.2` | The most that one page may cost. 0 means no limit |
| `cents_per_page` | Number | `0.05` | The limit of a page that needs the AI at all |
| `cents_per_question` | Number | `0.002` | Added to the limit for each question the AI gets |
| `cents_per_draft` | Number | `0.02` | Added to the limit for each draft |
| `max_fact_tokens` | Number | `400` | The most of the user's facts sent for one form. 0 means all |
| `cents_per_tailoring` | Number | `0.5` | The most that one tailored resume may cost, with its cover letter |
| `cents_per_file` | Number | `0.5` | The most that reading one reference file may cost. The end of a longer file is not read, and the user is told |
| `max_reference_tokens` | Number | `8000` | The most of the knowledge base sent for a tailored resume. The entries that fit the job best go first. 0 means all |
| `flex` | `yes`, `no` | `yes` | Half the price, about 3 seconds slower for each request |
| `cache` | `30m`, `12h`, `off` | `30m` | How long OpenAI keeps the profile ready for the next page |
| `reasoning` | `none`, `low`, `medium`, `high` | `none` | More is slower and costs more |
| `price` | Four numbers | `0.10, 0.125, 0.01, 0.50` | Dollars per million tokens: in, saved, reused, out. The limits are calculated with it, so keep it up to date |

## `[ollama]`

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `model` | Name of an Ollama model | `qwen3:4b-instruct-2507-q4_K_M` | Used for everything |

## `[server]`

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `hosts` | Names, with commas | `localhost, 127.0.0.1` | The addresses at which the server may be reached |
| `extensions` | Extension ids, with commas | Empty | Which extensions may use the server. Empty means any. **Fill this in for prod.** The id is at `chrome://extensions` |
| `portal` | An address | `http://localhost:5173` | Where the portal runs. Only it and the extension may use the server |
| `login` | `yes`, `no` | `yes` | Whether in-depth AI tasks, such as drafts and tailored resumes, need a login. `no` is only allowed in dev mode, to work without Supabase |

## `.env`

| Name | Meaning |
|---|---|
| `OPENAI_API_KEY` | The key for OpenAI. Never put it in another file, a log or the extension |
| `SUPABASE_URL` | The address of Supabase. Public |
| `SUPABASE_PUBLISHABLE_KEY` | Its publishable key. Public. The secret key is not needed: never put it here |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | For login with Google, see [portal.md](portal.md). The second one is secret |

`.env.example` has all of them.

`OLLAMA_URL` can be set in the environment if Ollama does not run at `http://localhost:11434`.

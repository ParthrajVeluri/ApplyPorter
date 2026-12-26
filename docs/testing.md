# Testing

## Automated tests

```sh
.venv/bin/python -m playwright install chromium      # once
.venv/bin/python -m pytest                           # everything, about 10 minutes
.venv/bin/python -m pytest tests/unit                # without the browser, quick
.venv/bin/python -m pytest tests/unit/test_facts.py  # one file
.venv/bin/python -m pytest -k dates                  # tests with "dates" in their name
```

Your own server can keep running: the tests start one on a free port and use it for the whole run. They never call
a real AI model; any attempt fails the test.

**`tests/unit/`: fast, without a browser**

| File | What it tests |
|---|---|
| `test_form_filler.py` | The checks on the AI's answers, and drafts |
| `test_simple_fields.py` | Answers from the resume, blocks, and draft warnings |
| `test_facts.py` | Learning, private facts and voluntary questions |
| `test_similar.py` | Sorting questions with the small language model |
| `test_model.py` | OpenAI and Ollama calls, costs, limits, settings |
| `test_tailoring.py` | Tailored resumes: what may be sent, which statements are refused, and finding the job's terms |
| `test_knowledge.py` | Reading and joining reference files, and private lines |
| `test_english.py` | That other languages are refused, and English with foreign names is not |
| `test_login.py` | Who may use the server, without Supabase |
| `test_modes.py` | Dev and prod mode, test pages and copies |
| `test_docs.py` | That everything is documented and links work |

**`tests/browser/`: the real extension in Chromium, slow**

| File | What it tests |
|---|---|
| `test_extension.py` | Filling, facts and files. [extension.py](../tests/extension.py) opens Chromium with the extension, and builds its panel first |
| `test_pages.py` | The same with several steps, blocks and dates |

**`tests/portal/`: logins and the portal, with the real Supabase on this computer.** Skipped if it does not run.
They create accounts at `example.com` and send emails only to the test inbox.

| File | What it tests |
|---|---|
| `test_accounts.py` | Logins, their cookies and renewal, false logins, and that users cannot reach each other's applications |
| `test_portal.py` | The portal in a browser |
| `test_panel.py` | The extension without a login, the login it shares with the portal, and "I submitted this" |
| `test_profile.py` | The profile page, and two windows that change the same folder |
| `test_tailor.py` | Tailored resumes, from the job page to the form, the knowledge base, and the finished files |

`tests/portal/conftest.py` has their shared parts. `tests/conftest.py` has the shared parts: the test server, made-up facts, and the block on real AI calls.

Some tests need your own `Resume.pdf` and `resume.json` in the project folder, and are skipped without them. Make the
second with `.venv/bin/python -m backend.profile.resume_reader Resume.pdf`. **Never write details from them into a test.**

The browser tests are slow. To save time, run `test_extension.py` and `test_pages.py` at the same time in two
terminals. With more than three at once, they can run out of time.

### Test data

| Path | What it is |
|---|---|
| `tests/data/test.config` | The settings of the tests |
| `tests/data/questions.json` | Questions of each kind |
| `tests/data/options.json` | Options of voluntary questions |
| `tests/data/claims.json` | True and false sentences for the draft warnings |
| `tests/resumes/` | Resumes with two columns, without headings, and scanned |

### Adding a test

- **A decision** (which answer, which warning): add it to a Python test. These take milliseconds.
- **Something on a page:** add the field to a page in `dev/pages/`, and check it in `test_pages.py`.
- A replaced model function goes in as `monkeypatch.setattr(model, "chat", ...)`, which works everywhere.

## Test pages

Start the server in dev mode and open <http://localhost:8000/>. No page sends anything.

| Page | What it has |
|---|---|
| `form.html` | One page with every kind of field |
| `workday.html` | An application with several steps, like Workday |
| `blocks.html` | Jobs, schools and projects to add. Try `?style=save`, `dialog`, `open`, `flat` or `filled` |
| `dates.html` | Every kind of date field |
| `empty.html` | No form |

## Copies of real pages

Never test on a company's live page. Make a copy:

```sh
.venv/bin/python -m dev.clone_page <url>
```

[clone_page.py](../dev/clone_page.py) opens the page once and saves its files in `dev/clones/`, which is not in git.
After a restart, the list at <http://localhost:8000/> links to it. [pages.py](../dev/pages.py) refuses everything
the copy tries to send, and tells the browser to block all other addresses.

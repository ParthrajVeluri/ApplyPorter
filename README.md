# ApplyPorter

ApplyPorter fills in job applications. You give it your resume once. On a company's application page you
click **Fill this form** in the Chrome side panel; it fills in what it knows, drafts answers to open
questions, and says what it left for you. You check everything and submit it yourself. It never submits.

It is a prototype that runs on your own computer: a small Python server, a Chrome extension, and a portal where you
see every application and its status, and fit your resume to a job.

## Set it up

You need Python 3.12 or newer, Node.js 20.19 or newer, Docker, Chrome 123 or newer, and an [OpenAI key](https://platform.openai.com/api-keys).
The commands are for Linux and WSL. It works in English only.

1. Install the libraries, and the tools that read resume files:
   ```sh
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   sudo apt install poppler-utils tesseract-ocr libreoffice pandoc
   ```
   Poppler reads PDFs, Tesseract reads scans, and the other two read Word, HTML and LaTeX files.
2. Get the small language model that compares questions (free, about 34 MB, runs on the processor):
   ```sh
   .venv/bin/python -m backend.language.similar
   ```
3. Get the portal's libraries, build the side panel of the extension, and start Supabase, which has the logins and the database. The first time takes a few
   minutes.
   ```sh
   npm --prefix web run setup
   npm --prefix web run supabase
   ```
4. Copy `.env.example` to `.env`, and fill in your OpenAI key and the `PUBLISHABLE_KEY` that the last command showed.
   The file stays on this computer and is not in git.
5. Start the server and the portal, each in its own terminal. Leave them running.
   ```sh
   .venv/bin/python server.py
   npm --prefix web run dev
   ```
6. Open <http://localhost:5173/> and create an account. The email to confirm it is in the test inbox,
   <http://localhost:54324/>. Nothing is really sent.
7. In Chrome, open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and choose
   the folder `extension`.

## Fill in your first form

1. Open <http://localhost:8000/>. It lists test pages that send nothing anywhere. Choose `form.html`.
2. Click the ApplyPorter icon in the toolbar. You need no login for this. In the panel, under **Profile**,
   choose your resume, and a folder in which your profile is saved.
3. Under **Fill**, click **Fill this form**.
4. For drafts of open questions, click **Log in**, which opens the portal. Back in the panel, click **Draft this**. If you are
   logged in before you fill in the form, the drafts come with it.
5. Check the page. Drafts have a blue outline until you review them. An orange outline means that a sentence
   may be made up.

## Tailor your resume to a job

1. In the portal, open **Profile** and choose the same folder. Under **Reference**, you can add other files
   about your work, such as notes, certificates or a LinkedIn PDF. Click **Update knowledge base** to have them read.
2. On a job page, click **Tailor resume** in the panel. The portal opens with a new resume for this job. It shows what each
   statement is based on, and what the job asks for that you have not shown.
3. Read and correct it, then click **Use in the form**, or save it as PDF or Word. You get a cover letter only if the
   form has a place for one.

## Every day

| To do this | Do that |
|---|---|
| Start everything | `npm --prefix web run supabase`, `.venv/bin/python server.py`, `npm --prefix web run dev` |
| Stop Supabase | `npm --prefix web run supabase:stop`. The data stays |
| See the effect of a changed Python file or setting | Restart the server |
| See the effect of a changed extension file | After a change in `web/src/panel/`, or an update of the libraries, run `npm --prefix web run extension`. Click the reload arrow at `chrome://extensions`, then open the panel again |
| Hide costs and technical details | `mode = prod` in [applyporter.config](applyporter.config), see [settings](docs/settings.md) |
| Run all tests | `.venv/bin/python -m pytest` |
| Something does not work | [Troubleshooting](docs/troubleshooting.md) |

## What is where

```
server.py             the web addresses of the server: start reading here
applyporter.config    all settings, including dev or prod mode
backend/              decides every answer, with one folder for each subject
extension/panel/      what the side panel does: start with main.js
extension/page/       reads and fills in the job page
extension/shared/     files, facts and resume: used by the panel and the portal
web/                  the portal: start with src/main.tsx. The views of the side panel are in src/panel/
supabase/             the database, its access rules, and the settings of the login
dev/                  test pages, and a tool that copies real pages
tests/                the automated tests: unit/ is fast, browser/ uses the real extension
docs/                 the guides below
logo/                 the logos
```

## Guides

| Guide | Read it to |
|---|---|
| [How it works](docs/how-it-works.md) | Follow one click from start to end. Best to read first |
| [Backend](docs/backend.md) | Find the Python file for a change |
| [Extension](docs/extension.md) | Find the script for a change, and see how pages are read and filled in |
| [Portal](docs/portal.md) | Change the portal, the login or the database, or switch on Google |
| [Server addresses](docs/api.md) | Know what the extension and the server send each other |
| [Settings](docs/settings.md) | Change a setting, or compare dev and prod mode |
| [Data and privacy](docs/data-and-privacy.md) | Know what is stored where, and what goes to OpenAI |
| [AI and costs](docs/ai-and-costs.md) | Change a prompt or the cost limit |
| [Testing](docs/testing.md) | Run or add tests, or copy a real page |
| [Troubleshooting](docs/troubleshooting.md) | Solve a problem |

The rules for working on this project are in [CLAUDE.md](CLAUDE.md).

**Not online yet.** Limits come first, for each user and for visitors without a login. Without them, one person could use
up the OpenAI credit.

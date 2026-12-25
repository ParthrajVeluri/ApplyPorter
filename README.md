# ApplyPorter

ApplyPorter fills in job applications. You give it your resume once. On a company's application page you
click **Fill this form** in the Chrome side panel; it fills in what it knows, drafts answers to open
questions, and says what it left for you. You check everything and submit it yourself. It never submits.

It is a prototype that runs on your own computer: a small Python server, and a Chrome extension.

## Set it up

You need Python 3.12 or newer, Chrome 123 or newer, and an [OpenAI key](https://platform.openai.com/api-keys).
The commands are for Linux and WSL.

1. Install the libraries, and the tools that read resume files:
   ```sh
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   sudo apt install poppler-utils tesseract-ocr libreoffice pandoc
   ```
   Poppler reads PDFs, Tesseract reads scans, and the other two read Word, HTML and LaTeX files.
2. Get the small language model that compares questions (free, about 120 MB, runs on the processor):
   ```sh
   .venv/bin/python -m backend.language.similar
   ```
3. Create a file `.env` in this folder with your key. It stays on the server and is not in git.
   ```
   OPENAI_API_KEY=your-key
   ```
4. Start the server. Leave it running.
   ```sh
   .venv/bin/python server.py
   ```
5. In Chrome, open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and choose
   the folder `extension`.

## Fill in your first form

1. Open <http://localhost:8000/>. It lists test pages that send nothing anywhere. Choose `form.html`.
2. Click the ApplyPorter icon in the toolbar. Under **Profile**, choose your resume, and a folder in which
   your profile is saved.
3. Under **Fill**, click **Fill this form**.
4. Check the page. Drafts have a blue outline until you review them. An orange outline means that a sentence
   may be made up.

## Every day

| To do this | Do that |
|---|---|
| Start the server | `.venv/bin/python server.py` |
| See the effect of a changed Python file or setting | Restart the server |
| See the effect of a changed extension file | Click the reload arrow at `chrome://extensions`, then open the panel again |
| Hide costs and technical details | `mode = prod` in [applyporter.config](applyporter.config), see [settings](docs/settings.md) |
| Run all tests | `.venv/bin/python -m pytest` |
| Something does not work | [Troubleshooting](docs/troubleshooting.md) |

## What is where

```
server.py             the web addresses of the server: start reading here
applyporter.config    all settings, including dev or prod mode
backend/              decides every answer, with one folder for each subject
extension/panel/      the side panel: start with main.js
extension/page/       reads and fills in the job page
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
| [Server addresses](docs/api.md) | Know what the extension and the server send each other |
| [Settings](docs/settings.md) | Change a setting, or compare dev and prod mode |
| [Data and privacy](docs/data-and-privacy.md) | Know what is stored where, and what goes to OpenAI |
| [AI and costs](docs/ai-and-costs.md) | Change a prompt or the cost limit |
| [Testing](docs/testing.md) | Run or add tests, or copy a real page |
| [Troubleshooting](docs/troubleshooting.md) | Solve a problem |

The rules for working on this project are in [CLAUDE.md](CLAUDE.md).

**Not online yet.** Login and limits for each user come first. Without them, anyone could use the OpenAI key
through the server.

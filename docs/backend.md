# Backend

The Python files in `backend/`, in one folder for each subject. Each file does one thing and starts with a note on what
that is. `server.py` has only the web addresses and calls these files.

## The files

**`filling/`: filling a form**

| File | What it does | Main functions |
|---|---|---|
| [form.py](../backend/filling/form.py) | The shapes of a field, a fact, a profile and an answer, and the reasons that the user reads | `Field`, `Fact`, `Profile`, `Answer` |
| [answers.py](../backend/filling/answers.py) | Fills in one page: all steps in order | `answer_fields()`, `ask_fields()` |
| [known_answers.py](../backend/filling/known_answers.py) | Answers that need no AI | `known_answer()`, `answer_files()` |
| [simple_fields.py](../backend/filling/simple_fields.py) | Finds a name, phone, employer and so on in the resume, also for blocks | `key_of()`, `from_resume()`, `section_value()` |
| [checks.py](../backend/filling/checks.py) | Refuses proposals of the AI that the profile does not support | `check_answer()`, `fits()` |
| [self_id.py](../backend/filling/self_id.py) | Voluntary questions, such as gender. The user's answer never goes to AI | `answer_self_id()`, `decline_option()` |

**`accounts/` and `tracking/`: logins and the list of applications.** See [portal.md](portal.md).

| File | What it does | Main functions |
|---|---|---|
| [login.py](../backend/accounts/login.py) | Checks the login that comes with a request | `signed_in()`, `may_use_ai()` |
| [database.py](../backend/tracking/database.py) | Reaches the database with the rights of the user who asks | `database()`, `all_rows()` |
| [applications.py](../backend/tracking/applications.py) | The addresses for the list of applications, and for deleting an account | `add_application()`, `change_application()` |

**`drafting/`: drafts for open questions**

| File | What it does | Main functions |
|---|---|---|
| [drafts.py](../backend/drafting/drafts.py) | Writes drafts for open questions and splits them into sentences | `draft_answers()`, `check_draft()` |
| [draft_warnings.py](../backend/drafting/draft_warnings.py) | Finds sentences that may be made up | `draft_warnings()`, `warning_for()` |

**`profile/`: the resume and the facts**

| File | What it does | Main functions |
|---|---|---|
| [resume_reader.py](../backend/profile/resume_reader.py) | Turns a resume file into JSON. Also a command: `.venv/bin/python -m backend.profile.resume_reader <resume>` | `read_text()`, `ask_model()`, `check()` |
| [facts.py](../backend/profile/facts.py) | Chooses the facts that fit a form | `usable()`, `relevant()`, `same_question()` |
| [learning.py](../backend/profile/learning.py) | Decides what an answer by the user means, and finds facts to tidy up | `learn()`, `classify()`, `tidy()` |
| [profile_lines.py](../backend/profile/profile_lines.py) | The profile as numbered lines, as the AI sees it | `profile_lines()`, `shared()` |

**`language/`: understanding text, without AI calls**

| File | What it does | Main functions |
|---|---|---|
| [text.py](../backend/language/text.py) | Compares texts by their words | `words()`, `phrase()`, `mentions()` |
| [labels.py](../backend/language/labels.py) | Loads the word lists | `LABELS`, `WORDS`, `SELF_ID` |
| [dates.py](../backend/language/dates.py) | Reads dates in many languages | `read_date()`, `date_in()` |
| [places.py](../backend/language/places.py) | Recognizes countries, states and cities | `countries_in()`, `place_parts()` |
| [similar.py](../backend/language/similar.py) | Finds questions with a similar meaning, with a small language model on the processor | `closeness()`, `clear_kind()` |

**`ai/`: the AI model**

| File | What it does | Main functions |
|---|---|---|
| [model.py](../backend/ai/model.py) | The only way to reach an AI model | `chat()` |
| [prompts.py](../backend/ai/prompts.py) | Every instruction for the AI | |
| [replies.py](../backend/ai/replies.py) | The forms in which the AI must reply. **Its docstrings are sent to the AI** | `AnswersAndDrafts`, `Resume` |
| [costs.py](../backend/ai/costs.py) | Counts costs and keeps to the limit | `spending()`, `asking()`, `estimate()` |

**Directly in `backend/`**

| File | What it does | Main functions |
|---|---|---|
| [settings.py](../backend/settings.py) | Reads the settings and knows the mode | `settings()`, `in_dev_mode()`, `AppError` |

The folder `data/` has the word lists, explained below.

## Good to know

- **Errors.** Raise `AppError(message, detail)`. The user reads `message`; `detail` is shown only in dev mode.
- **Similar is not the same.** `similar.py` sorts questions and suggests facts. It never decides on an answer,
  because "I am a veteran" is close to "I am not a veteran".
- **Nothing lasts.** The server will run on hosts that start and stop at any time, so no request may rely on
  what an earlier one left behind. The few things kept in memory only save time.

## Word lists: `data/form_labels.json`

JSON has no comments, so this is what its parts mean. Add a wording here before you write code for it.

| Part | What it holds |
|---|---|
| `simple_fields` | Labels for things in a resume: "Given name" → `first_name` |
| `not_in_resume` | Labels for things a resume does not say, such as salary |
| `sections`, `section_fields` | Headings of blocks, and labels inside them |
| `self_identification` | Known voluntary questions with the meaning of each option |
| `options`, `direct_questions` | Wordings of options, and questions that a yes or no answers |
| `files`, `file_examples` | Labels of file fields, and what the file is for |
| `topics` | Topics that the panel suggests for facts, and what they are about |
| `words` | Words that show what a question is about, such as consent or a signature. Also the words for draft warnings |
| `examples` | Example questions of each kind, for `similar.py` |
| `yes`, `no`, `now`, `degrees` | "Yes", "no", "present" and degrees in several languages |

After a change in `examples` or `file_examples`, run `.venv/bin/python -m backend.language.similar`. It saves the
numbers of the examples in `data/example_numbers.json`.

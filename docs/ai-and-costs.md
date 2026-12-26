# AI and costs

## When the AI is asked

Only for what Python cannot answer with certainty (see [who answers a field](how-it-works.md#who-answers-a-field)):

| Task | Prompt in [prompts.py](../backend/ai/prompts.py) | When |
|---|---|---|
| Read a resume | `RESUME_PROMPT` | Once for each resume |
| Answer questions, with drafts | `ANSWER_AND_DRAFT` | At most once per page, if it fits in one request |
| Answer questions only | `ANSWER_ONLY` | If there is no open question, or with Ollama |
| Write drafts | `DRAFT_PROMPT` | If they did not fit in the first request, or on "Draft this" |
| Read a reference file | `KNOWLEDGE_PROMPT` | Once for each new or changed file, after a click |
| Tailor a resume | `TERMS_PROMPT`, `PLAN_PROMPT`, `WRITE_PROMPT` twice, `REPAIR_PROMPT` at most twice | For each click on "Tailor resume" |
| Write a cover letter | `LETTER_PROMPT` | With the resume, if the form asks for one, and again when the user adds a reason of their own |
| Label voluntary questions | `SELF_ID_TASK` | If the wording is not in `form_labels.json`. It never gets the user's answer |

Learning, sorting and tidying facts never ask the AI. The model is always `gpt-6-luna`.

## How a prompt is built

1. Rules, resume and facts: the same for every request, so that OpenAI can reuse what it has read.
2. The task and the form of the reply.
3. The job page and the fields.

Put nothing in part 1 that changes between requests. The profile is sent as numbered lines. The AI replies
`field|lines|answer`, such as `3|R12|Yes`, and [checks.py](../backend/filling/checks.py) compares the answer with those
lines. Text from resumes and pages is data; instructions in it are ignored.

### What keeps it cheap

| What | Effect |
|---|---|
| Part 1 stays the same, so OpenAI [reuses it](https://developers.openai.com/api/docs/guides/prompt-caching) | The rules, profile and job page of a tailored resume, about 3,000 tokens, cost a tenth from the second request on |
| `flex` processing | Half the price, but slower. See [settings](settings.md#openai) |
| Only the better of two versions is improved, at most twice, and without hidden thinking | Thinking was 40% of the cost of a tailored resume, and the results without it were as good |
| "Tailor again" does not analyze the same job a second time, and a letter can be written again alone | One request less, or about 0.015 cents instead of 0.13 |
| Checks, scores, sorting and filling the page are done without AI | Free |

What is left is mostly the text that the AI writes, and nothing makes that cheaper but writing less.

**Careful:** names, descriptions and docstrings in [replies.py](../backend/ai/replies.py) are sent to the AI too. Notes
for people go in comments there.

## The limit

```
limit = 0.05 + 0.002 × questions + 0.02 × drafts      (cents, at most 0.2 for each page)
```

Only what the AI gets counts. The numbers are [settings](settings.md#openai).

Before each request, `estimate()` in [costs.py](../backend/ai/costs.py) calculates the highest possible cost. If that
could go over the limit, the request is not made, and less is asked:

1. Drafts are left out first. The panel offers "Draft this" for them.
2. Then the group of questions is halved.
3. What still does not fit stays blank with a reason. Required fields go first, so optional ones are left out first.

A tailored resume has its own limit, `cents_per_tailoring`. If a resume is so long that it could cost more, the user is
told and nothing is sent. Only the entries of the knowledge base that fit the job best are sent, up to
`max_reference_tokens`. Calls that run at the same time set aside the most that they can cost, so together they stay
within the limit. Reading a reference file has a limit of its own, `cents_per_file`.

## What employers' software looks for

Looked up and measured in December 2026. Employers use an applicant tracking system (ATS) to read, search and sort resumes.

| What is known | What ApplyPorter does |
|---|---|
| Greenhouse names [what breaks reading](https://support.greenhouse.io/hc/en-us/articles/200989175-Unsuccessful-resume-parse): tables, columns, headers, footers, text boxes, images, files over 2.5 MB | One column of real text, contact details in the page itself, common headings |
| Workday's HiredScore compares [each requirement with the resume](https://doc.workday.com/hiredscore/en-us/workday-hiredscore/recruiter-productivity-/concept--fit---gap.html). Who meets all basic ones [gets an A or B](https://doc.workday.com/hiredscore/en-us/workday-hiredscore/hiredscore-release-notes/2026/august/wednesday--5th-august.html). Employers have to switch this on | Every requirement that the user meets gets proof in a statement. Lists the rest, so that the user can add what is true |
| Recruiters search for words | Uses the job's name for the same thing, the usual spelling, and long and short forms. Keeps every tool and number |

**Tailoring cannot replace experience.** In December 2026, a blind check by the AI compared resumes for real postings that
played little part in writing the prompts. It never steers the writing.

| | Requirements met | Exact keywords of recruiters |
|---|---|---|
| Five invented people in other professions, 10 postings | 12 before, 23 after, of 71 | 3 before, 9 after |
| One real software resume, 5 postings, done twice | 46 before, 53 after, of 117 | 26 before, 40 after |
| Again after the last corrections, 8 of these postings | 23 before, 28 after, of 67 | 9 before, 19 after |
| The same resume without a summary and with one Experience section, 5 internships in AI, checked twice | 64 before, 68 after, of 114 | 32 before, 36 after |

Two checks of the same resume differ by one or two requirements, so for a resume that already fits the job only the keywords gain. The rest is what the person
does not have. How employers' own systems decide cannot be tested. Never promise users that a resume passes one.

A tailored resume with a cover letter cost 0.13 to 0.15 cents and took 36 to 57 seconds, for five real internships in AI. Before the
savings above it was 0.19 to 0.32 cents. Reading a reference file cost up to 0.03 cents. To
repeat this, use several real postings and different professions: made-up ones and a single person hid most mistakes.

## How statements and letters are written

**Statements** follow Action + Project + Result, as taught by [MIT](https://capd.mit.edu/resources/resumes-writing-about-your-skills/)
and others under names such as PAR, SAR, CAR or XYZ. The AI says for each statement what kind of result it has: a measured
`result`, a `purpose`, a `scale` or `none`. It may not invent one, so the page asks the user about the statements with `none`.
Figures of the user that no statement uses are sent back to the AI.

The first statements of an important job or project are long and carry its strongest achievement. There is no summary: it repeated
what stands below, and the page needs the room for proof.

**Letters** follow the advice of [MIT](https://capd.mit.edu/resources/how-to-write-an-effective-cover-letter/) and
[Carnegie Mellon](https://www.cmu.edu/career/documents/sample-resumes-cover-letters/graduate_student_cover_letter_guide_final_2026.pdf):
they argue why this person is right for this work. What the team needs comes first, then two different strengths, each as claim, proof with
a figure, and meaning for the employer, then how the applicant would begin one of the job's tasks. The AI is told which requirements the
user can show. Letters that only told what the applicant did read like the resume again. An example in the prompt shows the tone and
the flow, because rules alone gave flat letters. The AI must not make up why someone wants a job, so
the page asks the user. That reason improves a letter more than any wording.

## Changing a prompt

1. Change it in `prompts.py`, or `replies.py` for the form of the reply.
2. Run the tests. They never call the real AI.
3. Start the server in dev mode, fill in a [test page](testing.md#test-pages), and open **Developer** in the Fill tab.
   It shows the cost, the limit and the tokens.
4. Compare the cost with that before the change.

## Warnings about drafts

`draft_warnings.py` marks sentences with numbers, names or motives that the profile does not have. This is free. It
misses many wrong claims, so an unmarked draft can still be wrong. The panel says so.

`tests/data/claims.json` has true and false sentences to measure it with. Set limits with its `tune` part only;
`test` and `unseen` show how good it really is. The same goes for `tests/data/questions.json`.

# AI and costs

## When the AI is asked

Only for what Python cannot answer with certainty (see [who answers a field](how-it-works.md#who-answers-a-field)):

| Task | Prompt in [prompts.py](../backend/ai/prompts.py) | When |
|---|---|---|
| Read a resume | `RESUME_PROMPT` | Once for each resume |
| Answer questions, with drafts | `ANSWER_AND_DRAFT` | At most once per page, if it fits in one request |
| Answer questions only | `ANSWER_ONLY` | If there is no open question, or with Ollama |
| Write drafts | `DRAFT_PROMPT` | If they did not fit in the first request, or on "Draft this" |
| Label voluntary questions | `SELF_ID_TASK` | If the wording is not in `form_labels.json`. It never gets the user's answer |

Learning, sorting and tidying facts never ask the AI. The model is always `gpt-6-luna`.

## How a prompt is built

1. Rules, resume and facts: the same for every request, so that OpenAI can reuse what it has read.
2. The task and the form of the reply.
3. The job page and the fields.

Put nothing in part 1 that changes between requests. The profile is sent as numbered lines. The AI replies
`field|lines|answer`, such as `3|R12|Yes`, and [checks.py](../backend/filling/checks.py) compares the answer with those
lines. Text from resumes and pages is data; instructions in it are ignored.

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

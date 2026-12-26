# How it works

ApplyPorter has two parts. The **extension** reads the form, shows the panel and types the answers. The
**server** decides what each answer is. The extension never decides, and the server never keeps anything.

```mermaid
sequenceDiagram
    actor User
    participant Panel as Panel (extension/panel)
    participant Page as Job page (extension/page)
    participant Server as Server (backend)
    participant AI as OpenAI
    User->>Panel: clicks "Fill this form"
    Panel->>Page: which fields are there?
    Page-->>Panel: questions, kinds, options
    Panel->>Server: fields, resume, facts, job text
    Note over Server: Python answers what is certain
    Server->>AI: only the rest, without private facts
    AI-->>Server: proposals, each with its source lines
    Note over Server: Python checks every proposal
    Server-->>Panel: answer, draft, or blank with a reason
    Panel->>Page: enter the answers
    Panel-->>User: 14 filled, 1 draft, 3 for you
    User->>Page: checks, corrects and submits
```

## One click, step by step

`fillForm()` in [filling.js](../extension/panel/filling.js) runs these steps:

1. **Look at the page.** The page scripts are added, and list every field with its question, kind and options.
2. **Attach the resume.** This goes first, because some sites read it and fill in fields themselves.
3. **Add blocks.** For each job, school or project in the resume, it clicks "Add" and fills in the new fields.
   This needs no AI.
4. **Answer the fields.** The server gets up to 30 at a time. An answer can make new questions appear, so
   the page is read again up to three times.
5. **Write drafts** for open questions, if they did not come with the answers. This needs a login. Without one, these
   questions stay blank, and the panel offers to log in and then "Draft this". Everything before this works without a login.
6. **Show the result.** On a site with several steps, the user goes to the next page and clicks again.

If "Learn from my answers" is on, the page then notices what the user fills in by hand. The server proposes
what to do with it, and the panel saves it as a fact. This is free.

## Who answers a field

`answer_fields()` in [answers.py](../backend/filling/answers.py) takes the first of these that works:

| Order | Source | Example | Cost |
|---|---|---|---|
| 1 | A signature next to a date: always left for the user | "Full name" next to "Date signed" | Free |
| 2 | A draft that the user reviewed on another form | "What are you proud of?" | Free |
| 3 | The resume, or a fact about the same thing | "First name", "Notice period" | Free |
| 4 | Only the user can do it: blank with a reason | "I agree to the terms" | Free |
| 5 | The user's saved answer to a voluntary question, or "I don't want to answer" | "Gender" | Free if the wording is known |
| 6 | The AI proposes, Python checks | "Which shift suits you?" | See [costs](ai-and-costs.md) |

If nothing works, the field stays blank and the panel says why.

## A tailored resume, step by step

1. **Before**, the user can add other files under **Profile, Reference**. "Update knowledge base" has them read into
   entries, each with its statements. The user can correct them. See [the files](data-and-privacy.md#the-files-in-the-users-folder).
2. **In the panel**, the user clicks "Tailor resume" on the job page. The portal asks for a login if there is none. The panel reads the job description and the
   form, and the server says whether a field asks for a cover letter. Only then is one written.
3. **In the portal**, which opens in a new tab, the resume, public facts and knowledge base are sent to the server with the
   job. The extension passes the job on inside the browser.
4. **On the server**, `tailor()` in [tailor.py](../backend/tailoring/tailor.py) builds the resume from scratch:
   1. The AI lists what the job asks for. It does not see the user yet, so that it reads the job as an employer means it.
   2. It says which lines of the user show each term, and which entries to use. A term is `shown` if a line has its words.
      `follows` means that it is certain from a line, such as REST APIs from building a FastAPI service. These are marked.
      Numbers, degrees and licences never follow. The rest is `missing` and never used.
   3. It writes two versions, without a summary, each statement as [action, project and result](ai-and-costs.md#how-statements-and-letters-are-written). Employers, titles, dates and degrees are copied by Python.
   4. **Python checks** every statement against its lines: no new number, name, role or missing term. It adds up the terms,
      takes the better version, and has the AI improve what is refused, not proven yet or without its figure, up to twice, as long as that helps.
      What still fails becomes the user's own words.
   5. All jobs stand in one section with the newest first, also voluntary work, which is marked. Jobs that fit better have more statements.
5. **One page** is filled by the browser, down to the lower margin. What does not fit is listed under "Not used".
6. **The user** sees what each statement is based on, can edit everything, and looks at **Match**: the terms with proof, those
   that are missing, and conditions that no wording can change. If they do have something that is missing, they can say so, and it is
   added to their notes. The same goes for a statement without a result. They can also say why they want this job, and have only the letter
   written again. A statement whose file does not name the employer stays off until the user adds it. No check finds
   every mistake, and the page says so.
7. **Use the result:** save it as PDF or Word, or click "Use in the form". The next click on "Fill this form" in that
   tab then attaches the PDFs, and enters the letter as a draft if the form has a text box for it.

## The rules, and where the code keeps them

| Rule | Where |
|---|---|
| Never submit | `withoutSubmitting()` in [enter.js](../extension/page/enter.js) blocks submission while the scripts work. They click only answers, "Add" and "Save" in a block |
| Never fill in without a click | `fill()` in [filling.js](../extension/panel/filling.js) is started only by the button. Nothing is added to a page before that, or before "Read this job" |
| Never make up facts | The AI must name the profile lines it used. `check_answer()` in [checks.py](../backend/filling/checks.py) refuses what they do not say. Drafts and cover letters are marked by [draft_warnings.py](../backend/drafting/draft_warnings.py). Tailored statements are checked by [claims.py](../backend/tailoring/claims.py) |
| Never send self-identification answers or private facts to AI | `usable()` in [facts.py](../backend/profile/facts.py) lets only facts through that are marked as not private. [self_id.py](../backend/filling/self_id.py) compares the answers itself. `is_private()` in [private.py](../backend/knowledge/private.py) leaves out such lines of reference files, if it recognizes them |
| Never keep personal content on the server | There is no database. `note_problem()` in [server.py](../server.py) logs where an error happened, never its text |
| Stay within the cost limit | `allowed_output()` in [costs.py](../backend/ai/costs.py) refuses a call that could go over it |

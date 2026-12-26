# Portal, login and database

The portal is where users see their applications. [Supabase](https://supabase.com) handles the login and the database.
On your computer both run in Docker.

| To do this | Do that |
|---|---|
| Start or stop Supabase | `npm --prefix web run supabase`, `npm --prefix web run supabase:stop` |
| Start the portal | `npm --prefix web run dev`, then <http://localhost:5173/> |
| Read the emails | <http://localhost:54324/>. Nothing is really sent |
| See the address and keys of Supabase | `npm --prefix web run supabase:keys` |
| Update the types after a change of an address in Python | `npm --prefix web run types` |
| Check the code and build it | `npm --prefix web run build` |

## The files in `web/src/`

| Path | What it is |
|---|---|
| `main.tsx` | The pages, and who may see them. Start reading here |
| `pages/` | One file for each page |
| `components/` | The table, the board, the details and the forms |
| `panel/` | The views of the extension's side panel, see [extension](extension.md) |
| `components/ui/` | Made by [shadcn/ui](https://ui.shadcn.com). Add one with `npx shadcn@latest add <name>` |
| `components/profile/` | The resume editor, the facts, tidying up, the reference files and the knowledge base |
| `components/documents/` | The statements of a resume, the match with the job, the cover letter and the preview |
| `lib/documents/` | Tailored resumes: `store.ts` keeps them, `layout.ts` says what stands where, and `pdf.tsx`, `word.ts` and `fonts.ts` make the files |
| `lib/auth.ts` | The login |
| `lib/profile.ts` | The resume and facts, in the user's folder or in this tab |
| `lib/knowledge.ts` | The reference files, and `knowledge.json` with what was read from them |
| `lib/session.ts` | What this tab keeps if there is no folder |
| `lib/api.ts` | Asks our server. Changes show at once, and are taken back if the server refuses them |
| `lib/api-types.d.ts` | Made by `npm run types`. Do not edit it |
| `index.css` | Colours and the font, the same as in the extension's `panel.css` |

The portal asks our server at `/api`, which Vite passes on to port 8000. On a real server, the host must do the same.

## How the login works

There is one login, for the portal and the extension. The extension also works without it: only drafts, tailored documents, the
knowledge base and the list of applications need it.

1. The user logs in on the portal. Supabase checks the email address and password, or Google, and gives the portal two
   tokens: a signed one for one hour, and one that gets the next.
2. The portal hands both to our server and forgets them. The server puts them in cookies that no script can read, and
   keeps nothing itself.
3. The browser sends the cookies with each request, also with those of the extension. "Log in" in the extension only opens
   the portal, and the extension asks `GET /session` who is logged in.
4. [login.py](../backend/accounts/login.py) checks the signature with Supabase's public key. If the first token has run out,
   it gets new ones and sends them along with the reply. Only the server does this.
5. [database.py](../backend/tracking/database.py) passes the token on, so the database checks it again and shows only
   the rows of this user.

A new account works only after its email address is confirmed. A new password ends all other logins. Logging out in the
portal or in the extension ends both.

**Whose profile it is.** After "Log out" in the extension, it starts again with an empty profile. If the login ended somewhere else, the
profile of that user is hidden. They can log in again, export what is not in a folder, or go on without a login, which clears
the profile from the extension. Another user never sees it. What someone uses before they log in stays open after the login. If
they also have a folder from an earlier login, the panel says that it was not opened.

## The profile page

The page shows and changes the same files as the extension: see [the files in the folder](data-and-privacy.md). Both use
the code in [extension/shared/](../extension/shared/), so a rule for the files is written once.

- Browsers keep permissions apart for each address, so the user picks the folder once in the portal and once in the
  extension. Chrome may ask for permission again later.
- Both read the folder again when their window gets the focus. The extension also does so before it fills in a form.
- Without a folder, or in a browser that cannot use one, the profile stays in the tab until it is closed. The page says
  so, and logging out asks whether to export first.
- A resume is read when its file is chosen. To read it again, the user chooses the file again. The portal and the
  extension ask first, as that replaces the corrections.
- Changes to the resume are saved with a button, changes to facts at once.
- Parts of `resume.json` that the editor does not show are kept.

## Tailored resumes

[What happens from the click to the form](how-it-works.md#a-tailored-resume-step-by-step) is explained elsewhere. For
changes, this is good to know:

- **PDF and Word come from the same list of blocks**, `resumeBlocks()` in `layout.ts`. Change the content there and the look
  in `pdf.tsx` and `word.ts`. Both are one column of real text under ordinary headings, which application systems can read.
- **The page is filled by itself**, once, in `fill()`: the least useful statements go until it fits, or more are added while
  there is room. A job never disappears, nor its best statement. After that, only the user changes it.
- **No space is left empty.** `fit()` takes the largest letters that fit, and shares out what is left between the lines, so the last
  one ends at the lower margin. There is a limit, `airy()`: a resume with very little in it ends earlier. The size changes in half
  points only, as in Word.
- **Fonts.** The PDF uses Carlito, which is as wide as the Calibri of the Word file, so both end their lines at the same
  words. Letters that it lacks are named on the page; Word shows them.
- **Line heights in Word are exact.** Without that, Word makes a line higher than the PDF does, and the page overflows. Its
  lower margin is one line smaller than in the PDF, in case Word breaks a line at another word.
- **After saving**, the server reads the file back and the page names what a program would not find in it.
- **Older documents.** `store.ts` gives each document a version. One that it does not know is left untouched, and the page
  offers to tailor again.
- **The extension talks to the portal** only from the addresses under `externally_connectable` in its
  `manifest.json`. Change that when the portal moves to another address.

## The database

[The migrations](../supabase/migrations/) have the tables and the access rules. The database writes the history of the
status itself. To change something, add a migration with `npx supabase migration new <name>` in `web/`, then run
`npx supabase migration up`. Never edit one that others have used. `npx supabase db reset` **deletes all accounts and
applications** on your computer.

## Switch on Google

1. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), create an OAuth client of the type
   "Web application". Its redirect address is `http://127.0.0.1:54321/auth/v1/callback`.
2. Put the id and the secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
3. Set `enabled` to `true` under `google` in [config.jsonc](../supabase/config.jsonc), and restart Supabase.

The button then appears in the portal. If an email address has an account already, Supabase
connects the two, but only if the address was confirmed.

## Good to know

- Emails sent in the first seconds after Supabase starts have its own text and a link that does not fit the portal. Ask
  for a new one.
- The limits for logins in `config.jsonc` are high because of the tests. Set them lower on a real server. The one for
  renewing logins (`token_refresh`, 150 if it is not set) counts for each address, and all renewals come from our server:
  set it much higher than the others.
- On a real server, the extension must ask the server at the portal's own host, as the cookies belong to that host. Set
  `extensions` in `applyporter.config` too, so that no other extension can use the login.
- Supabase's own address, which is public, can tell whether an email address has an account. The portal does not show it.

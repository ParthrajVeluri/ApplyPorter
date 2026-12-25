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
| `components/ui/` | Made by [shadcn/ui](https://ui.shadcn.com). Add one with `npx shadcn@latest add <name>` |
| `components/profile/` | The resume editor, the facts and tidying up |
| `lib/auth.ts` | The login |
| `lib/profile.ts` | The resume and facts, in the user's folder or in this tab |
| `lib/api.ts` | Asks our server. Changes show at once, and are taken back if the server refuses them |
| `lib/api-types.d.ts` | Made by `npm run types`. Do not edit it |
| `index.css` | Colours and the font, the same as in the extension's `panel.css` |

The portal asks our server at `/api`, which Vite passes on to port 8000. On a real server, the host must do the same.

## How the login works

1. Supabase checks the email address and password, or Google, and gives the browser a signed token for one hour.
2. The portal and the extension send it with each request. Each has its own login.
3. [login.py](../backend/accounts/login.py) checks the signature with Supabase's public key.
4. [database.py](../backend/tracking/database.py) passes the token on, so the database checks it again and shows only
   the rows of this user.

A new account works only after its email address is confirmed. A new password ends all other logins.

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

The button then appears in the portal and in the extension. If an email address has an account already, Supabase
connects the two, but only if the address was confirmed.

## Good to know

- Emails sent in the first seconds after Supabase starts have its own text and a link that does not fit the portal. Ask
  for a new one.
- The limits for logins in `config.jsonc` are high because of the tests. Set them lower on a real server.
- Supabase's own address, which is public, can tell whether an email address has an account. The portal does not show it.

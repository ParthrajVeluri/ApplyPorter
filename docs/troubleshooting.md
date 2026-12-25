# Troubleshooting

Use `mode = dev` in `applyporter.config` first, and restart the server. Error messages are then exact.

## The panel

| What you see | What to do |
|---|---|
| "The ApplyPorter server is not running" or "cannot be reached" | Start it: `.venv/bin/python server.py` |
| "ApplyPorter is not available" or "Supabase cannot be reached" when you log in | Start it: `npm --prefix web run supabase`. Check `SUPABASE_URL` and the key in `.env` |
| No email comes | On your own computer, emails go to <http://localhost:54324/> |
| "ApplyPorter has no access to this page" | Click its icon in the toolbar while the job page is open |
| "Allow access to the form from ..." | The form comes from another site. Click the button to allow it |
| "No form fields found on this page" | Wait until the page has loaded, or open the page with the form itself |
| "Reconnect folder" | Chrome forgot its permission for your folder. Click it |
| "facts.json could not be read" | Your facts were restored from the backup. The damaged file is still in the folder |
| A field is blank | The reason is under it in "Left for you". Fill it in once; it is remembered if that is possible |
| A fact is not used | It may be private. Untick **Private** under Profile if AI may use it |
| Changed files of the extension have no effect | Reload it at `chrome://extensions`, then open the panel again |

## The server

| What you see | What to do |
|---|---|
| "No OpenAI key" | Add `OPENAI_API_KEY=...` to `.env` and restart |
| "OpenAI did not accept the key" | Check the key in `.env` |
| "Your OpenAI account has no credit left" | Add some at platform.openai.com |
| "OpenAI has no room for low-priced requests" | Try again in a minute, or set `flex = no`, which doubles the cost |
| "... is not installed" while reading a resume | Install the tools from step 1 of the [setup](../README.md#set-it-up) |
| "No text was found in this file" | It may be a photo of poor quality. Try the original PDF or Word file |
| "address already in use" | The server is running already, perhaps in another terminal |
| "only the ApplyPorter extension may use this" | The host or extension is not in `[server]`, see [settings](settings.md#server) |
| "ApplyPorter is not available right now" | Prod mode hides the reason. The server's log says where in the code it happened |
| `unknown setting` or `must be` at start | There is a mistake in `applyporter.config`. The message names it |
| No test pages at `localhost:8000` | They exist in dev mode only |

## The tests

| What you see | What to do |
|---|---|
| Tests are skipped | They need `Resume.pdf` and `resume.json`, or `python -m backend.language.similar` was not run |
| "Executable doesn't exist" | Run `.venv/bin/python -m playwright install chromium` |
| Browser tests run out of time | Run fewer at the same time |

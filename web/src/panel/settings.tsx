// The tab Settings: two switches, where the user's data goes, and the account.
import { SERVER } from '@extension/config.js'
import { logOut } from '@extension/panel/account.js'
import { switchSetting } from '@extension/panel/main.js'
import { guard } from '@extension/panel/state.js'
import { Action, Card, localModel, LogIn, Rows, SMALL, SwitchRow, usePanel } from '@/panel/parts'

const LINK = 'text-[13px] font-medium text-link hover:underline'

/** The switches, the notice about the user's data, and the account. */
export function SettingsView() {
  const { learn, decline, info, portal, user } = usePanel()
  const change = (name: string) => (on: boolean) => void guard(switchSetting)(name, on)
  return (
    <>
      <Rows>
        <SwitchRow id="learn" title="Learn from my answers" on={learn} onChange={change('learn')}
          hint="Remembers what you fill in yourself after you click the button, for the next form. Free, without AI." />
        <SwitchRow id="decline" title="Prefer not to answer" on={decline} onChange={change('decline')}
          hint="Chooses that option for voluntary questions you have not answered, such as gender, ethnicity, veteran status and disability. A fact you saved is used first." />
      </Rows>
      <Card className="space-y-1.5">
        <h3 className="font-semibold">Where your data goes</h3>
        <p id="privacy" className={SMALL}>{privacy(info)}</p>
      </Card>
      {portal && (
        <Card id="account" className="space-y-1.5">
          <h3 className="font-semibold">Account</h3>
          <p id="account-email" className={SMALL}>{user?.email ?? 'You are not logged in. You need a login for drafts of long answers, tailored resumes and your list of applications.'}</p>
          <div className="flex gap-3.5">
            {user
              ? <><a id="open-portal" className={LINK} href={portal} target="_blank">My applications</a><Action id="log-out" onClick={logOut}>Log out</Action></>
              : <LogIn id="log-in-account" />}
          </div>
        </Card>
      )}
      {info?.mode === 'dev' && (
        <Card id="technical" className="space-y-1.5">
          <h3 className="font-semibold">Developer</h3>
          <p id="technical-text" className={SMALL}>
            Dev mode. Model: {info.models.join(', ')} ({info.provider}){typeof info.on_gpu === 'number' && `, ${Math.round(info.on_gpu * 100)}% on the graphics card`}.
          </p>
          <a id="test-pages" className={LINK} href={`${SERVER}/`} target="_blank">Open the test pages</a>
        </Card>
      )}
    </>
  )
}

/** Tells the user who gets their text. */
function privacy(info: { provider: string; cached: boolean; mode: string } | null) {
  if (!info) return 'Not connected to the ApplyPorter server.'
  if (info.provider !== 'openai') return `Your data goes to ${localModel(info)}.`
  return `Your resume, extra facts, form questions and part of the job page are sent to OpenAI. OpenAI does not train on them unless you opt in, but may keep them for up to 30 days to check for abuse${
    info.cached ? ', and keeps an encrypted form of your profile for up to 24 hours' : ''}. Private facts and self-identification answers, such as gender or disability, are not sent to OpenAI. They do go to the ApplyPorter server while a form is filled in, which does not store them.`
}

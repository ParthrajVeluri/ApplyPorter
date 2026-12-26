// The side panel of the extension: three tabs, or the login after one has ended. extension/panel/ has what the buttons do and
// what is shown; vite.extension.config.ts builds this into extension/build/.
import { goOn } from '@extension/panel/account.js'
import { reconnect } from '@extension/panel/profile.js'
import { openTab } from '@extension/panel/state.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { FillView } from '@/panel/fill'
import { Action, Banner, Card, exportPart, localModel, LogIn, usePanel } from '@/panel/parts'
import { ProfileView } from '@/panel/profile'
import { SettingsView } from '@/panel/settings'
import './panel.css'

const VIEWS = { fill: ['Fill', FillView], profile: ['Profile', ProfileView], settings: ['Settings', SettingsView] } as const

/** The tabs, or the login if the profile belongs to someone who is not logged in any more. */
function Panel() {
  const { tab, message, notice, reconnect: closed, loggedOut, info } = usePanel()
  return (
    <>
      <header className="flex items-center gap-2.5 py-3.5">
        <img src="/icons/48.png" alt="" className="size-[26px] rounded-[7px] ring-1 ring-border" />
        <h1 className="text-[15px] font-semibold">ApplyPorter</h1>
      </header>
      {message && <Banner id="message" warn role="alert" className="sticky top-2 z-10 mb-3">{message}</Banner>}
      {loggedOut && <Login />}
      {/* The tabs stay on the page, so that nothing typed in them is lost. */}
      <Tabs value={tab} onValueChange={openTab} hidden={loggedOut} className="gap-4">
        <TabsList className="w-full rounded-xl border bg-card p-1 group-data-horizontal/tabs:h-[42px]">
          {Object.entries(VIEWS).map(([name, [title]]) => (
            <TabsTrigger key={name} value={name} id={`tab-${name}`} aria-controls={`${name}-view`} className="text-[13px]">{title}</TabsTrigger>
          ))}
        </TabsList>
        {notice && <Banner id="notice" role="status">{notice}</Banner>}
        {closed && <Banner id="reconnect-box">Chrome needs your permission to open your folder again. <Action id="reconnect" onClick={reconnect}>Reconnect folder</Action></Banner>}
        {Object.entries(VIEWS).map(([name, [, View]]) => (
          <TabsContent key={name} value={name} forceMount hidden={name !== tab} id={`${name}-view`} aria-labelledby={`tab-${name}`} className="grid content-start gap-3 *:min-w-0"><View /></TabsContent>
        ))}
      </Tabs>
      <footer id="provider" className="mt-[18px] text-center text-[12.5px] text-muted-foreground">
        {info && (info.provider === 'openai' ? 'Your text is sent to OpenAI. Details are in Settings.' : `Uses ${localModel(info)}.`)}
      </footer>
    </>
  )
}

/** For a login that has ended: log in again, or go on without. A profile that is only here can still be saved. */
function Login() {
  const { profile, folder } = usePanel()
  return (
    <Card id="login" className="grid gap-3.5">
      <h2 className="text-xl font-semibold">You are logged out</h2>
      <p className="text-[12.5px] text-muted-foreground">Log in on the ApplyPorter website to go on with your profile, then come back here. Without a login you start with an empty profile. Files in your folder stay.</p>
      <LogIn id="log-in" variant="default" />
      <Action id="go-on" variant="outline" onClick={goOn}>Go on without a login</Action>
      {!folder && !!(profile?.resume || profile?.facts.length) && (
        <div id="left-behind" className="space-y-1.5">
          <p className="text-[12.5px]">Your profile is still in this browser and not in a folder. Export it if you want to keep it.</p>
          <div className="flex flex-wrap gap-x-3.5 gap-y-1.5">
            <Action id="save-resume" onClick={() => exportPart('resume')}>Export resume</Action>
            <Action id="save-facts" onClick={() => exportPart('facts')}>Export facts</Action>
          </div>
        </div>
      )}
    </Card>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Panel /></StrictMode>)

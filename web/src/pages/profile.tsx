// The user's profile: where it is kept, the resume, and the facts.
import { DownloadIcon, FileTextIcon, FolderIcon, UploadIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router'
import { Facts } from '@/components/profile/facts'
import { Ask, FileButton } from '@/components/profile/parts'
import { ResumeEditor } from '@/components/profile/resume-editor'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { attempt } from '@/lib/attempt'
import { canUseFolder, chooseResume, exportPart, importFile, pickFolder, reconnect, refresh, start, unsaved, useProfile } from '@/lib/profile'

const RESUMES = '.pdf,.doc,.docx,.odt,.rtf,.txt,.md,.html,.tex,.png,.jpg,.jpeg'

export default function Profile() {
  const user = useOutletContext<string>()
  const profile = useProfile()
  const [params, setParams] = useSearchParams()
  const dirty = useRef(false) // whether the editor has unsaved changes
  useEffect(() => {
    void start(user)
    const look = () => void attempt(() => refresh(dirty.current))
    look()
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [user])

  return (
    <div className="mx-auto max-w-3xl">
      <Link to="/" className="text-sm text-link hover:underline">Applications</Link>
      <h1 className="mt-2 mb-6 text-2xl font-semibold">Profile</h1>
      {profile.phase === 'loading' ? <Skeleton className="h-40 rounded-xl" /> : (
        <div className="space-y-8">
          <div className="divide-y rounded-xl border">
            <Place />
            <ResumeFile dirty={dirty} />
          </div>
          <Tabs value={params.get('show') === 'facts' ? 'facts' : 'resume'} onValueChange={(show) => setParams(show === 'facts' ? { show } : {}, { replace: true })} className="gap-6">
            <TabsList>
              <TabsTrigger value="resume" className="px-4">Resume</TabsTrigger>
              <TabsTrigger value="facts" className="px-4">Facts {!!profile.facts.length && <span className="tabular-nums opacity-60">{profile.facts.length}</span>}</TabsTrigger>
            </TabsList>
            {/* Both stay in the page, so that nothing typed is lost by looking at the other. */}
            <TabsContent value="resume" forceMount className="text-base data-[state=inactive]:hidden">
              {profile.resume
                ? <ResumeEditor key={profile.version} resume={profile.resume} onDirty={(on) => { dirty.current = on }} />
                : <p className="py-8 text-center text-sm text-muted-foreground">{profile.busy ?? 'Choose your resume to see and correct what was read from it.'}</p>}
            </TabsContent>
            <TabsContent value="facts" forceMount className="text-base data-[state=inactive]:hidden"><Facts facts={profile.facts} /></TabsContent>
          </Tabs>
        </div>
      )}
    </div>
  )
}

/** Where the profile is kept, and how to keep it. */
function Place() {
  const { phase, folder, resume, facts } = useProfile()
  if (phase === 'locked') {
    return (
      <Row icon={<FolderIcon />} title="Open your folder again" text="Chrome needs your permission after a while.">
        <Button onClick={() => attempt(reconnect)}>Reconnect folder</Button>
        <Button variant="ghost" onClick={() => attempt(pickFolder)}>Choose another</Button>
      </Row>
    )
  }
  if (folder) {
    return (
      <Row icon={<FolderIcon />} title={`Saved in “${folder}”`} text="Choose the same folder in the extension, and both use the same profile.">
        <Button variant="outline" onClick={() => attempt(pickFolder)}>Change folder</Button>
      </Row>
    )
  }
  const text = !resume && !facts.length ? 'Without a folder, your profile is lost when you close this tab.'
    : unsaved() ? 'Not saved. What you do not export or put in a folder is lost when you close this tab.' : 'You exported everything. This tab still has a copy until you close it.'
  return (
    <Row icon={<FolderIcon />} title={canUseFolder ? 'Keep your profile in a folder' : 'This browser cannot save to a folder'} text={canUseFolder ? text : `${text} Chrome can use a folder.`}>
      {canUseFolder && <Button onClick={() => attempt(pickFolder)}>Choose folder</Button>}
      <FileButton accept=".json" onFile={(file) => attempt(() => importFile(file))}><UploadIcon />Import</FileButton>
      {resume && <Button variant="outline" onClick={() => exportPart('resume')}><DownloadIcon />resume.json</Button>}
      {!!facts.length && <Button variant="outline" onClick={() => exportPart('facts')}><DownloadIcon />facts.json</Button>}
    </Row>
  )
}

/** The original file. Choosing one has it read. */
function ResumeFile({ dirty }: { dirty: { current: boolean } }) {
  const { file, resume, busy, notes } = useProfile()
  const [asking, setAsking] = useState<(() => void) | null>(null)
  // Reading replaces resume.json, with what the user corrected in it.
  const careful = (action: () => unknown) => {
    if ((resume && file) || dirty.current) setAsking(() => () => void attempt(action))
    else void attempt(action)
  }
  const state = busy ?? (!resume ? (file ? 'Not read yet. Choose the file again.' : 'None yet.') : file ? 'Attached to forms as it is. Answers come from the text below.' : 'Choose the original file too, so that it can be attached to forms.')
  return (
    <div>
      <Row icon={<FileTextIcon />} title={file ?? 'Resume'} text={state} live>
        <FileButton accept={RESUMES} disabled={!!busy} variant={file && resume ? 'outline' : 'default'} onFile={(chosen) => careful(() => chooseResume(chosen))}>
          {file && resume ? 'Replace' : 'Choose resume'}
        </FileButton>
      </Row>
      <p className="px-5 pb-5 text-sm text-muted-foreground">
        To read it, we send its text through our server to OpenAI, which may keep it for up to 30 days to check for abuse. <Link to="/settings" className="text-link hover:underline">Where your data goes</Link>
      </p>
      {!!notes.length && (
        <details open className="border-t px-5 py-4 text-sm">
          <summary className="cursor-pointer font-medium">{notes.length === 1 ? '1 thing' : `${notes.length} things`} to check</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">{notes.map((note, i) => <li key={i} className="wrap-anywhere">{note}</li>)}</ul>
        </details>
      )}
      <Ask
        open={!!asking}
        title="Replace the resume?"
        text="The file you chose is read, which replaces the text below, with everything you corrected in it. Your facts stay."
        yes="Replace"
        onYes={() => { asking?.(); setAsking(null) }}
        onNo={() => setAsking(null)}
      />
    </div>
  )
}

const Row = ({ icon, title, text, live, children }: { icon: ReactNode; title: string; text: string; live?: boolean; children: ReactNode }) => (
  <section className="flex flex-wrap items-center gap-x-4 gap-y-3 p-5 [&>svg]:size-5 [&>svg]:text-muted-foreground">
    {icon}
    <div className="min-w-0 flex-1 basis-60">
      <h2 className="font-medium wrap-anywhere">{title}</h2>
      <p className="text-sm text-muted-foreground" role={live ? 'status' : undefined}>{text}</p>
    </div>
    <div className="flex flex-wrap gap-2">{children}</div>
  </section>
)

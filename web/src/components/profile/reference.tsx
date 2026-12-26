// The user's other files and notes, and the knowledge base that is made from them for tailored resumes.
import { FileTextIcon, RefreshCwIcon, Trash2Icon, UploadIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Knowledge } from '@/components/profile/knowledge'
import { Ask } from '@/components/profile/parts'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/attempt'
import { addFiles, outdated, removeFile, saveNotes, update, useKnowledge, type FileState } from '@/lib/knowledge'
import { useProfile } from '@/lib/profile'

const KINDS = '.pdf,.doc,.docx,.odt,.rtf,.txt,.md,.html,.tex,.png,.jpg,.jpeg,.csv,.xlsx,.xls,.ods,.pptx,.ppt,.odp'
const STATES: Record<FileState['state'], string> = { new: 'New, not read yet', changed: 'Changed since it was read', read: '', failed: '', gone: 'No longer in the folder. The next update takes out what it said.' }

export function Reference() {
  const { files, notes, busy } = useKnowledge()
  const { folder } = useProfile()
  const [text, setText] = useState<string | null>(null) // what the user is typing, or null
  const [removing, setRemoving] = useState<string | null>(null)
  const waiting = outdated(files)
  const failed = files.some((f) => f.state === 'failed')
  return (
    <div className="space-y-8">
      <section aria-label="Files" className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Add anything that says more about your work than your resume does: older resumes, project reports, reviews, certificates,
          a list of projects as a spreadsheet, or your LinkedIn profile as a PDF. Tailored resumes and cover letters can use it.
          {folder && ` You can also copy files into the folder “reference” inside “${folder}”.`}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <label className="cursor-pointer has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:pointer-events-none has-disabled:opacity-50">
              <UploadIcon />Add files
              <input type="file" multiple accept={KINDS} disabled={!!busy} className="sr-only" onChange={({ target }) => {
                const chosen = Array.from(target.files ?? [])
                target.value = '' // so that the same file can be chosen again
                if (chosen.length) void attempt(() => addFiles(chosen))
              }} />
            </label>
          </Button>
          <Button disabled={!!busy || !(waiting || failed)} onClick={() => attempt(update)}><RefreshCwIcon />Update knowledge base</Button>
        </div>
        <p className="text-sm text-muted-foreground" role="status">
          {busy ?? (waiting ? 'There are changes to read. The update sends the text of new and changed files to OpenAI.' : files.length ? 'Everything here has been read.' : 'No files yet.')}
        </p>
        {!!files.length && (
          <ul className="divide-y rounded-xl border" aria-label="Reference files">
            {files.map(({ name, state, note }) => (
              <li key={name} className="flex items-center gap-3 p-3">
                <FileTextIcon className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium wrap-anywhere">{name === 'notes.txt' ? 'Your notes' : name}</p>
                  <p className={`text-sm wrap-anywhere ${state === 'read' ? 'text-muted-foreground' : 'text-interviewing'}`}>{note || STATES[state]}</p>
                </div>
                {name !== 'notes.txt' && state !== 'gone' && <Button variant="ghost" size="icon" disabled={!!busy} aria-label={`Remove ${name}`} title="Remove" onClick={() => setRemoving(name)}><Trash2Icon /></Button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Notes" className="space-y-3">
        <h2 className="font-medium">Your notes</h2>
        <Textarea
          aria-label="Your notes"
          className="min-h-40"
          placeholder={'Example Ltd, 2028\nTrained 8 new drivers on the night routes.'}
          value={text ?? notes}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text !== null && attempt(async () => { await saveNotes(text); setText(null) })}
        />
        <p className="text-sm text-muted-foreground">Say which employer or project each part is about.</p>
      </section>

      <Knowledge />

      <p className="text-sm text-muted-foreground">
        Your files stay in your folder, or in this tab until you close it. To read them, their text passes through our server to
        OpenAI, and what fits a job is sent again when you tailor a resume. Lines that look like passwords, identity numbers or
        details such as gender or health are left out first, but not every one is recognized. <Link to="/settings" className="text-link hover:underline">Where your data goes</Link>
      </p>
      <Ask
        open={!!removing}
        title={`Delete ${removing}?`}
        text={folder ? `This deletes the file from “${folder}/reference”, and takes out what it said about you.` : 'This takes out the file and what it said about you.'}
        yes="Delete"
        onYes={() => { const name = removing!; setRemoving(null); void attempt(() => removeFile(name)) }}
        onNo={() => setRemoving(null)}
      />
    </div>
  )
}

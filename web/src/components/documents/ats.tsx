// What the job asks for, and where it stands in the resume. It works like the software of employers, as
// far as that is known, but it is not their score, and the page says so.
import { CheckIcon, CircleHelpIcon, PlusIcon, RefreshCwIcon, XIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Condition, Match, Tailored, Term } from '@/lib/documents/store'
import { attempt } from '@/lib/attempt'
import { addNote } from '@/lib/knowledge'

export function Ats({ doc, found, busy, onAgain }: { doc: Tailored; found: Match | null; busy: boolean; onAgain: () => void }) {
  const [added, setAdded] = useState<string[]>([])
  const at = (place: string) => doc.terms.filter((t, i) => t.state !== 'missing' && (found?.found[i] ?? '') === place)
  const missing = doc.terms.filter((t) => t.state === 'missing' && !added.includes(t.text))
  const now = found ? found.found.filter((place, i) => place && doc.terms[i].state !== 'missing').length : null
  const before = doc.terms.filter((t) => t.before).length
  return (
    <div className="space-y-6 text-sm">
      <div className="rounded-xl border p-4">
        <p className="text-base font-medium">
          {now === null ? 'Comparing…' : `Your resume has ${now} of the ${doc.terms.length} terms that this job asks for. Your original has ${before}.`}
        </p>
        <p className="mt-1 text-muted-foreground">
          Employers’ software and recruiters look for such terms. This is ApplyPorter’s own check, not an employer’s score, and no
          resume is sure to get through.
        </p>
      </div>
      {!!doc.conditions.length && (
        <Part title="Conditions of the job" text="No wording can change these. Check them before you spend time on this application.">
          <ul className="space-y-1.5">{doc.conditions.map((c) => <Demand key={c.text} condition={c} />)}</ul>
        </Part>
      )}
      <Part title="Shown by a statement" show={at('proven').length}><Terms terms={at('proven')} /></Part>
      <Part title="Only in your skills" show={at('listed').length}><Terms terms={at('listed')} /></Part>
      <Part title="Yours, but not used yet" text="Work these into a statement that shows them, if they are true for it." show={found ? at('').length : 0}><Terms terms={at('')} sources /></Part>
      <Part title="Not in your profile" show={missing.length} text="Do you have experience with any of these? Choose it and say what you did. It is added to your notes and helps with every later job. Leave out what you do not have.">
        <Missing terms={missing} onAdded={(term) => setAdded((old) => [...old, term])} />
      </Part>
      {!!added.length && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-card p-4" role="status">
          <p className="min-w-0 flex-1 basis-60">Added to your notes: {added.join(', ')}. Tailor again to use it. Your notes are then read by OpenAI, and this version stays.</p>
          <Button disabled={busy} onClick={onAgain}><RefreshCwIcon />{busy ? 'Working…' : 'Tailor again'}</Button>
        </div>
      )}
    </div>
  )
}

const Part = ({ title, text, show = 1, children }: { title: string; text?: string; show?: number; children: ReactNode }) =>
  show ? (
    <section aria-label={title} className="space-y-2">
      <h3 className="font-medium">{title}</h3>
      {text && <p className="text-muted-foreground">{text}</p>}
      {children}
    </section>
  ) : null

const STATES = {
  met: { icon: <CheckIcon className="text-offer" />, label: 'You seem to meet this' },
  unmet: { icon: <XIcon className="text-rejected" />, label: 'You do not seem to meet this' },
  unclear: { icon: <CircleHelpIcon className="text-interviewing" />, label: 'Your files do not say' },
}
const Demand = ({ condition: { text, state } }: { condition: Condition }) => (
  <li className="flex items-start gap-2 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">
    {STATES[state].icon}
    <span className="min-w-0 wrap-anywhere">{text} <span className="text-muted-foreground">· {STATES[state].label}</span></span>
  </li>
)

const Required = ({ must }: { must: boolean }) => (must ? null : <span className="text-muted-foreground"> · a plus</span>)

const Terms = ({ terms, sources = false }: { terms: Term[]; sources?: boolean }) => (
  <ul className="flex flex-wrap gap-2">
    {[...terms].sort((a, b) => Number(b.must) - Number(a.must)).map((t) => (
      <li key={t.text} className="max-w-full rounded-lg border px-2.5 py-1 wrap-anywhere">
        {t.text}<Required must={t.must} />
        {t.state === 'follows' && <span className="text-interviewing"> · follows from your work</span>}
        {(sources || t.state === 'follows') && !!t.sources.length && <span className="block text-xs text-muted-foreground">{t.sources[0]}</span>}
      </li>
    ))}
  </ul>
)

/** Asks what the user did with something that the job wants. The answer goes into their notes. */
function Missing({ terms, onAdded }: { terms: Term[]; onAdded: (term: string) => void }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [text, setText] = useState('')
  const add = () =>
    attempt(async () => {
      if (!chosen || !text.trim()) return
      await addNote(`${chosen}: ${text.trim()}`)
      onAdded(chosen)
      setChosen(null)
      setText('')
    })
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {[...terms].sort((a, b) => Number(b.must) - Number(a.must)).map((t) => (
          <Button key={t.text} variant="outline" aria-pressed={chosen === t.text} className="h-auto max-w-full py-1 whitespace-normal aria-pressed:border-ring" onClick={() => setChosen(chosen === t.text ? null : t.text)}>
            <PlusIcon />{t.text}<Required must={t.must} />
          </Button>
        ))}
      </div>
      {chosen && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void add() }}>
          <label className="min-w-0 flex-1 basis-72 space-y-1.5">
            <span>What did you do with “{chosen}”, and where?</span>
            <Input autoFocus value={text} placeholder="Used it at Example Ltd in 2028 to plan 12 routes" onChange={(e) => setText(e.target.value)} />
          </label>
          <Button type="submit" disabled={!text.trim()}>Add to my notes</Button>
        </form>
      )}
    </div>
  )
}

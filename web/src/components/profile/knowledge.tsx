// The entries of the knowledge base, each with what it says and where that comes from. The user can
// correct an entry or leave it out; the files are not changed.
import { EyeIcon, EyeOffIcon } from 'lucide-react'
import { useState } from 'react'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/attempt'
import { correct, correctFact, useKnowledge, type Joined } from '@/lib/knowledge'

const KINDS: Record<string, string> = {
  job: 'Jobs', project: 'Projects', education: 'Education', course: 'Courses', certificate: 'Certificates', award: 'Awards',
  volunteering: 'Volunteering', publication: 'Publications', other: 'Other',
}
const PARTS = { name: 'Name', role: 'Role', where: 'Where', start_date: 'Start', end_date: 'End', link: 'Link' } as const

export function Knowledge() {
  const { entries, other } = useKnowledge()
  if (!entries.length && !other.length) return null
  return (
    <section aria-label="Knowledge base" className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">Knowledge base</h2>
        <p className="mt-1 text-sm text-muted-foreground">What was read from your files. Correct what is wrong, or leave an entry out. If files disagree, your resume counts first, then the newest file.</p>
      </div>
      {Object.entries(KINDS).map(([kind, title]) => {
        const mine = entries.filter((e) => (e.kind in KINDS ? e.kind : 'other') === kind)
        return !!mine.length && (
          <section key={kind} aria-label={title}>
            <h3 className="mb-2 font-medium">{title}</h3>
            <Accordion type="multiple" className="rounded-xl border">
              {mine.map((entry) => (
                <AccordionItem key={entry.id} value={entry.id} className="px-4">
                  <AccordionTrigger>
                    <span className={`min-w-0 wrap-anywhere ${entry.hidden ? 'opacity-50' : ''}`}>
                      {[entry.role, entry.name].filter(Boolean).join(', ')}
                      <span className="block text-sm font-normal text-muted-foreground">{[[entry.start_date, entry.end_date].filter(Boolean).join(' – '), entry.facts.length === 1 ? '1 statement' : `${entry.facts.length} statements`, entry.hidden && 'left out'].filter(Boolean).join(' · ')}</span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent><Details entry={entry} /></AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </section>
        )
      })}
      {!!other.length && (
        <section aria-label="More facts">
          <h3 className="mb-2 font-medium">More facts</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm">{other.map((f) => <li key={f.text} className="wrap-anywhere">{f.text} <span className="text-muted-foreground">· {f.source}</span></li>)}</ul>
        </section>
      )}
    </section>
  )
}

function Details({ entry }: { entry: Joined }) {
  return (
    <div className="space-y-4 px-1 pb-1">
      <div className="grid gap-3 sm:grid-cols-2">
        {(Object.keys(PARTS) as (keyof typeof PARTS)[]).map((part) => (
          <label key={part} className="space-y-1 text-sm">
            <span className="text-muted-foreground">{PARTS[part]}</span>
            <Saved value={entry[part]} onSave={(text) => correct(entry.id, { values: { [part]: text } })} />
          </label>
        ))}
      </div>
      <ul className="space-y-3">
        {entry.facts.map((fact, i) => (
          <li key={fact.text}>
            <Saved long label={`Statement ${i + 1}`} value={fact.text} onSave={(text) => correctFact(entry.id, fact.text, text)} />
            <p className="mt-1 px-1 text-xs text-muted-foreground wrap-anywhere">{fact.source}</p>
          </li>
        ))}
      </ul>
      {!!entry.skills.length && <p className="text-sm text-muted-foreground wrap-anywhere">Skills: {entry.skills.join(', ')}</p>}
      <Button variant="outline" onClick={() => attempt(() => correct(entry.id, { hidden: !entry.hidden }))}>
        {entry.hidden ? <><EyeIcon />Use it again</> : <><EyeOffIcon />Leave it out of resumes</>}
      </Button>
    </div>
  )
}

/** A field that is saved when the user leaves it. An empty statement is left out. */
function Saved({ value, label, long, onSave }: { value: string; label?: string; long?: boolean; onSave: (text: string) => Promise<void> }) {
  const [text, setText] = useState<string | null>(null)
  const Field = long ? Textarea : Input
  return (
    <Field
      aria-label={label}
      {...(long && { rows: 1, className: 'min-h-9 resize-none' })}
      value={text ?? value}
      onChange={(e: { target: { value: string } }) => setText(e.target.value)}
      onBlur={() => text !== null && void attempt(async () => { if (text.trim() !== value) await onSave(text.trim()); setText(null) })}
    />
  )
}

// The tailored resume in the order of its page: every statement with what it is based on, and what is
// not used. Everything can be changed.
import { EyeIcon, EyeOffIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/attempt'
import { addNote } from '@/lib/knowledge'
import { period, sectionsOf } from '@/lib/documents/layout'
import type { Point, ResumeEntry, SkillGroup, Tailored } from '@/lib/documents/store'

type Change = (change: Partial<Tailored>) => void

export function Changes({ doc, onChange }: { doc: Tailored; onChange: Change }) {
  const setEntry = (id: string, change: Partial<ResumeEntry>) => onChange({ entries: doc.entries.map((e) => (e.id === id ? { ...e, ...change } : e)) })
  const off = doc.entries.filter((e) => !e.on)
  return (
    <div className="space-y-8">
      <p className="text-sm text-muted-foreground">
        AI wrote these statements for this job from what you provided. They were checked, but not every mistake is found, so
        read each one before you use it. Employers, titles, schools and dates come from your files.
      </p>
      {sectionsOf(doc).map(({ heading, kind, entries }) =>
        kind === 'skills' ? <Skills key="skills" groups={doc.skills} onChange={(skills) => onChange({ skills })} /> : entries.some((e) => e.on) && (
          <section key={kind + heading} aria-label={heading} className="space-y-4">
            <h2 className="text-lg font-semibold">{heading}</h2>
            {entries.filter((e) => e.on).map((entry) => <EntryBox key={entry.id} entry={entry} onChange={(change) => setEntry(entry.id, change)} />)}
          </section>
        ),
      )}
      {!!off.length && (
        <section aria-label="Not used" className="space-y-3">
          <h2 className="text-lg font-semibold">Not used</h2>
          <p className="text-sm text-muted-foreground">These help less for this job, or there is no room for them.</p>
          <ul className="divide-y rounded-xl border">
            {off.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 p-3">
                <span className="min-w-0 px-1 text-sm wrap-anywhere">{nameOf(entry)}</span>
                <Button variant="outline" onClick={() => setEntry(entry.id, { on: true, points: entry.points.some((p) => p.on) ? entry.points : entry.points.map((p, i) => (i === 0 && !p.unsure ? { ...p, on: true } : p)) })}><EyeIcon />Put back</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

const nameOf = (entry: ResumeEntry) => [entry.title, entry.organization].filter(Boolean).join(', ')

const Group = ({ title, side, children }: { title: string; side?: ReactNode; children: ReactNode }) => (
  <section aria-label={title}>
    <div className="mb-2 flex items-center justify-between gap-3">
      <h3 className="min-w-0 font-medium wrap-anywhere">{title}</h3>
      {side}
    </div>
    <div className="divide-y rounded-xl border empty:hidden">{children}</div>
  </section>
)

function EntryBox({ entry, onChange }: { entry: ResumeEntry; onChange: (change: Partial<ResumeEntry>) => void }) {
  const set = (point: Point, change: Partial<Point>) => onChange({ points: entry.points.map((p) => (p === point ? { ...p, ...change } : p)) })
  const row = (point: Point, i: number) => <Statement key={i} point={point} about={nameOf(entry)} label={`Statement ${i + 1}`} onChange={(change) => set(point, change)} />
  const all = entry.points.map((point, i) => ({ point, i }))
  const off = all.filter(({ point }) => !point.on)
  return (
    <Group
      title={nameOf(entry)}
      side={
        <div className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
          <span className="hidden sm:inline">{period(entry)}</span>
          {!['experience', 'education'].includes(entry.kind) && <Button variant="ghost" size="icon" aria-label={`Leave out ${nameOf(entry)}`} title="Leave out" onClick={() => onChange({ on: false })}><EyeIcon /></Button>}
        </div>
      }
    >
      {all.filter(({ point }) => point.on).map(({ point, i }) => row(point, i))}
      {!!off.length && (
        <details open={off.some(({ point }) => point.unsure)}>
          <summary className="cursor-pointer px-4 py-3 text-sm text-muted-foreground">{off.length === 1 ? '1 more statement' : `${off.length} more statements`}, not used</summary>
          <div className="divide-y border-t">{off.map(({ point, i }) => row(point, i))}</div>
        </details>
      )}
    </Group>
  )
}

/** One statement with what it is based on. */
function Statement({ point, label, about, onChange }: { point: Point; label: string; about?: string; onChange: (change: Partial<Point>) => void }) {
  const follows = point.follows.filter((term) => point.text.toLowerCase().includes(term.toLowerCase()))
  return (
    <div className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1.5 p-3">
      <Textarea aria-label={label} rows={1} className={`min-h-9 resize-none ${point.on ? '' : 'opacity-60'}`} value={point.text} onChange={(e) => onChange({ text: e.target.value })} />
      <Button variant="ghost" size="icon" aria-label={point.on ? 'Leave out' : 'Put back'} title={point.on ? 'Leave out' : 'Put back'} onClick={() => onChange({ on: !point.on })}>
        {point.on ? <EyeIcon /> : <EyeOffIcon />}
      </Button>
      <div className="col-span-2 space-y-1 px-1 text-xs text-muted-foreground wrap-anywhere">
        {!!follows.length && <p className="text-interviewing">Your files do not say this in these words, but it follows from them: {follows.join(', ')}</p>}
        {point.note && <p className="text-interviewing">{point.note}</p>}
        {about && point.on && point.impact === 'none' && <Result about={about} />}
        {point.own ? <p>Your own words</p> : !!point.sources.length && (
          <details>
            <summary className="cursor-pointer">Based on {point.sources.length === 1 ? '1 line' : `${point.sources.length} lines`} of yours</summary>
            <ul className="mt-1 list-disc space-y-1 pl-4">{point.sources.map((source) => <li key={source}>{source}</li>)}</ul>
          </details>
        )}
      </div>
    </div>
  )
}

/** Asks for what came of the work, if no file says it. A result is what makes a statement strong. */
function Result({ about }: { about: string }) {
  const [text, setText] = useState('')
  const [added, setAdded] = useState(false)
  if (added) return <p role="status">Added to your notes. Tailor again to use it.</p>
  return (
    <details>
      <summary className="cursor-pointer text-interviewing">No result yet. Do you know one?</summary>
      <form className="mt-2 flex flex-wrap items-end gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); void attempt(async () => { await addNote(`${about}: ${text.trim()}`); setAdded(true) }) }}>
        <label className="min-w-0 flex-1 basis-72 space-y-1.5">
          <span>What changed, by how much, or for how many people?</span>
          <Input value={text} placeholder="Cut the time for a report from 3 hours to 20 minutes" onChange={(e) => setText(e.target.value)} />
        </label>
        <Button type="submit" variant="outline" disabled={!text.trim()}>Add to my notes</Button>
      </form>
    </details>
  )
}

function Skills({ groups, onChange }: { groups: SkillGroup[]; onChange: (groups: SkillGroup[]) => void }) {
  const set = (at: number, change: Partial<SkillGroup>) => onChange(groups.map((g, i) => (i === at ? { ...g, ...change } : g)))
  const read = (text: string, group: SkillGroup) => // a comma in brackets belongs to the skill
    text.split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean).map((s) => group.skills.find((old) => old.text === s) ?? { text: s, follows: false })
  const follows = groups.flatMap((g) => g.skills.filter((s) => s.follows).map((s) => s.text))
  return (
    <section aria-label="Skills" className="space-y-3">
      <h2 className="text-lg font-semibold">Skills</h2>
      <div className="divide-y rounded-xl border">
        {groups.map((group, i) => (
          <div key={i} className="grid gap-2 p-3 sm:grid-cols-[11rem_1fr]">
            <Input aria-label={`Name of skill group ${i + 1}`} value={group.name} onChange={(e) => set(i, { name: e.target.value })} />
            <Textarea aria-label={`Skills in group ${i + 1}`} rows={1} className="min-h-9 resize-none" defaultValue={group.skills.map((s) => s.text).join(', ')} onChange={(e) => set(i, { skills: read(e.target.value, group) })} />
          </div>
        ))}
      </div>
      {!!follows.length && <p className="text-xs text-interviewing wrap-anywhere">Your files do not name these, but they follow from what you did: {follows.join(', ')}</p>}
    </section>
  )
}

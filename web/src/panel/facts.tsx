// The list of facts in the tab Profile, the "Private" boxes, and tidying up a long list.
import { changeFacts, classifyFacts, editFact, findTidy, mergePair, noteUse, putBack, setPrivate, TIDY_FROM } from '@extension/panel/facts.js'
import { guard } from '@extension/panel/state.js'
import { profile } from '@extension/panel/storage.js'
import { omitBy, pickBy, union, without } from 'es-toolkit'
import { PlusIcon, XIcon } from 'lucide-react'
import { startTransition, useOptimistic, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { Fact } from '@/lib/profile'
import { Action, Actions, Card, Fold, SMALL } from '@/panel/parts'

const TOPICS = ['Authorized to work in (country)', 'Needs visa sponsorship in (country)', 'Earliest start date', 'Notice period', 'Expected salary',
  'Willing to relocate', 'Willing to work in the office', 'Willing to travel', 'Country I live in', 'City I live in', 'Languages I speak',
  'Highest education', 'Website', 'Has a driving licence', 'Preferred first name', 'Pronouns', 'What I am looking for in my next job']

const find = (id: string): Fact | undefined => profile.facts.find((f) => f.id === id)

/** All facts, and rows for new ones. */
export function Facts({ facts }: { facts: Fact[] }) {
  const [added, setAdded] = useState<string[]>([]) // ids of rows that are not complete yet
  const done = (id: string) => setAdded((ids) => without(ids, id))
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 id="profile-state" className="font-semibold">{facts.length || 'No'} {facts.length === 1 ? 'fact' : 'facts'}</h3>
        <Action id="add-fact" onClick={() => setAdded((ids) => [...ids, crypto.randomUUID()])}><PlusIcon />Add</Action>
      </div>
      <Fold title="What are facts?">
        <p className={SMALL}>Things forms ask that your resume does not say. Be specific, for example “Authorized to work in Canada” and “Yes”. Facts marked as private are never sent to AI.</p>
      </Fold>
      <div id="facts" className="space-y-2">
        {union(facts.map((f) => f.id), added).map((id) => <Row key={id} id={id} fact={facts.find((f) => f.id === id)} onDone={() => done(id)} />)}
      </div>
      <datalist id="topics">{TOPICS.map((topic) => <option key={topic}>{topic}</option>)}</datalist>
      <Tidy many={facts.length >= TIDY_FROM} />
    </section>
  )
}

const FIELD = 'w-full min-w-0 border-b border-transparent bg-transparent py-0.5 outline-none placeholder:text-muted-foreground focus:border-link'

/** One fact, which saves what the user changes in it. fact: undefined until both parts are filled in */
function Row({ id, fact, onDone }: { id: string; fact?: Fact; onDone: () => void }) {
  const [typed, setTyped] = useState<{ topic?: string; value?: string }>({}) // what is not saved yet
  const [hidden, setHidden] = useState(false) // of a fact that is not saved yet
  const { topic, value } = { topic: '', value: '', ...fact, ...typed }
  const save = guard(async () => {
    const whole = { topic: topic.trim(), value: value.trim() }
    if (!whole.topic || !whole.value) return // a fact needs both; use × to remove it
    const edit = pickBy(whole, (text, part) => text !== fact?.[part])
    if (Object.keys(edit).length) {
      await changeFacts((facts: Fact[]) => editFact(facts, id, edit, { ...whole, ...(hidden && { private: true }) }))
      classifyFacts().catch(() => {}) // tried again before filling
      onDone()
    }
    setTyped((now) => omitBy(now, (text, part) => text === typed[part])) // the user may be typing on
  })
  const field = (part: 'topic' | 'value') => ({
    value: { topic, value }[part],
    onChange: (event: { target: { value: string } }) => setTyped((now) => ({ ...now, [part]: event.target.value })),
    onBlur: save,
    onKeyDown: ({ key }: { key: string }) => { if (key === 'Enter') void save() },
  })
  const remove = async () => {
    onDone()
    await changeFacts((facts: Fact[]) => facts.filter((f) => f.id !== id))
  }
  return (
    <div className="fact grid grid-cols-[1fr_auto] items-center gap-x-2 rounded-xl border bg-card py-2 pr-2 pl-3 focus-within:border-input">
      <input autoFocus={!fact} placeholder="Topic" aria-label="Topic" list="topics" className={`topic text-[12.5px] text-muted-foreground ${FIELD}`} {...field('topic')} />
      <input placeholder="Your answer" aria-label="Your answer" className={`value row-start-2 font-medium ${FIELD}`} {...field('value')} />
      <div className="col-start-2 row-start-1">{fact ? <PrivateBox fact={fact} brief /> : <Box on={hidden} onChange={setHidden} />}</div>
      <Button variant="ghost" size="icon-sm" className="remove col-start-2 row-start-2 justify-self-end text-muted-foreground" aria-label="Remove this fact" title="Remove" onClick={guard(remove)}><XIcon /></Button>
    </div>
  )
}

// ---------- The "Private" boxes ----------

const LOCKED = 'Always private: it is about you as a person (such as gender or health), and is never sent to an AI model.'
const HELD = 'Not sent to AI. It fills in only the same question. Untick to let AI use it in other forms.'
const OPEN = 'AI may use this. Tick to keep it from being sent from now on. What earlier forms sent cannot be taken back.'

/** brief: why it is private shows only while the user is at this box; screen readers always read it. */
export const Box = ({ on, locked, why, brief, onChange }: { on: boolean; locked?: boolean; why?: string; brief?: boolean; onChange: (on: boolean) => void }) => (
  <label className="private group/box flex w-fit cursor-pointer items-center gap-1.5 text-xs text-muted-foreground has-disabled:cursor-default" title={locked ? LOCKED : on ? HELD : OPEN}>
    <input type="checkbox" className="size-3.5 accent-link" checked={on} disabled={locked} onChange={(event) => onChange(event.target.checked)} />
    Private{why && <span className={brief ? 'sr-only group-focus-within/box:not-sr-only group-hover/box:not-sr-only' : ''}>· {why}</span>}
  </label>
)

/** The box of a saved fact. Self-identification (it has a kind) cannot be unticked. */
export function PrivateBox({ fact, brief }: { fact: Fact; brief?: boolean }) {
  const [on, setOn] = useOptimistic(fact.private !== false)
  const change = (next: boolean) => {
    if (!next && fact.maybe_private && !confirm(`“${fact.topic}” looks like a question about you as a person, such as gender, age or health. Let AI use it anyway?`)) return
    startTransition(async () => {
      setOn(next)
      await guard(setPrivate)(fact.id, next)
    })
  }
  return <Box on={on} locked={!!fact.kind} brief={brief} why={fact.kind ? 'always, as it is about you as a person' : on ? 'untick to let AI use it' : ''} onChange={change} />
}

// ---------- Tidying up ----------

type Item = { key: string; text: string; actions: Record<string, () => unknown> }
const different = new Set<string>() // pairs that the user wants to keep apart
const say = (fact: Fact) => `${fact.topic}: ${fact.value}`

/** Lists facts that mean the same or are not used any more. Nothing changes without a click. */
function Tidy({ many }: { many: boolean }) {
  const [items, setItems] = useState<Item[] | null>(null)
  const put = (key: string, item?: Item) => setItems((all) => all!.flatMap((x) => (x.key !== key ? [x] : item ? [item] : [])))
  // Makes a change, and offers to undo it.
  const decide = (key: string, ids: string[], done: (fact: Fact) => string, change: (facts: Fact[]) => Fact[]) => async () => {
    const before = ids.map(find)
    if (!before.every((fact) => !!fact)) return put(key) // removed meanwhile
    await changeFacts(change)
    put(key, { key, text: done(before[0]), actions: { Undo: async () => { await putBack(before); put(key) } } })
  }
  const start = async () => {
    const { similar, unused }: { similar: [Fact, Fact][]; unused: Fact[] } = await findTidy()
    const pairs = similar.map(([one, two]) => {
      const key = `${one.id} ${two.id}`
      const keep = (id: string, gone: string) => decide(key, [id, gone], (fact) => `Kept: ${say(fact)}`, (facts) => mergePair(facts, id, gone))
      return { key, text: `Do these mean the same?\n1. ${say(one)}\n2. ${say(two)}`, actions: {
        'Keep only 1': keep(one.id, two.id), 'Keep only 2': keep(two.id, one.id), 'Keep both': () => { different.add(key); put(key) } } }
    })
    setItems([...pairs.filter(({ key }) => !different.has(key)), ...unused.map((fact) => ({
      key: fact.id, text: `Not used for 6 months: ${say(fact)}`, actions: {
        Remove: decide(fact.id, [fact.id], ({ topic }) => `Removed: ${topic}`, (facts) => facts.filter((f) => f.id !== fact.id)),
        Keep: async () => { await noteUse(new Set([fact.id])); put(fact.id) } } }))])
  }
  if (!many && !items?.length) return null // tidying up makes the list shorter, which must not end it
  return (
    <Card id="tidy" className="space-y-2">
      <p className={SMALL}>You have many facts. Only those that fit a form are used, but a short list is easier to keep right.</p>
      <Action id="tidy-start" variant="outline" className="w-full" onClick={start}>Tidy up</Action>
      <ul className="space-y-2.5">
        {items?.map(({ key, text, actions }) => <li key={key} className="space-y-2 rounded-xl border bg-background p-3.5 wrap-anywhere"><p className="whitespace-pre-wrap">{text}</p><Actions of={actions} /></li>)}
        {items && !items.length && <li>Nothing to tidy up.</li>}
      </ul>
    </Card>
  )
}

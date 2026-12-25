// The user's facts: what forms ask and the resume does not say.
import { changeFacts, classifyFacts, editFact, putBack, setPrivate, TIDY_FROM } from '@shared/facts.js'
import { PlusIcon, SearchIcon, XIcon } from 'lucide-react'
import { lazy, Suspense, useDeferredValue, useId, useState } from 'react'
import { toast } from 'sonner'
import { Ask } from '@/components/profile/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/attempt'
import type { Fact } from '@/lib/profile'

const Tidy = lazy(() => import('@/components/profile/tidy'))
const SEARCH_FROM = 8 // facts, from which on a search box helps

const sortOut = () => void classifyFacts().catch(() => {}) // tried again before a form is filled in

export function Facts({ facts }: { facts: Fact[] }) {
  const [search, setSearch] = useState('')
  const [many, setMany] = useState(false) // stays on, as tidying up makes the list shorter
  if (!many && facts.length >= TIDY_FROM) setMany(true)
  const wanted = useDeferredValue(search.trim().toLowerCase())
  const shown = wanted ? facts.filter((f) => `${f.topic}\n${f.value}`.toLowerCase().includes(wanted)) : facts
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Things forms ask that your resume does not say. Be specific, for example “Authorized to work in Canada” and “Yes”.
        Private facts are never sent to AI, and fill in only the same question.
      </p>
      <NewFact />
      {many && <Suspense><Tidy /></Suspense>}
      {facts.length >= SEARCH_FROM && (
        <div className="relative">
          <SearchIcon className="absolute top-3 left-3 size-4 text-muted-foreground" />
          <Input type="search" aria-label="Search your facts" placeholder={`Search ${facts.length} facts`} className="h-10 pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}
      {!!shown.length && (
        <ul className="divide-y rounded-xl border" aria-label="Facts">
          {shown.map((fact) => <Row key={fact.id} fact={fact} />)}
        </ul>
      )}
      {!shown.length && <p className="py-8 text-center text-sm text-muted-foreground">{facts.length ? 'No fact matches.' : 'No facts yet.'}</p>}
    </div>
  )
}

function NewFact() {
  const [topic, setTopic] = useState('')
  const [value, setValue] = useState('')
  const [hidden, setHidden] = useState(false)
  const id = useId()
  const add = () =>
    attempt(async () => {
      const whole = { topic: topic.trim(), value: value.trim(), ...(hidden ? { private: true } : {}) }
      await changeFacts((facts: Fact[]) => editFact(facts, crypto.randomUUID(), {}, whole))
      sortOut()
      setTopic('')
      setValue('')
      setHidden(false)
      document.getElementById(id)?.focus()
    })
  return (
    <form
      aria-label="New fact"
      className="flex flex-wrap items-center gap-2 rounded-xl bg-card p-3"
      onSubmit={(event) => { event.preventDefault(); void add() }}
    >
      <Input id={id} required pattern=".*\S.*" aria-label="New topic" placeholder="Topic" className="h-10 flex-1 basis-48 bg-background" value={topic} onChange={(e) => setTopic(e.target.value)} />
      <Input required pattern=".*\S.*" aria-label="New answer" placeholder="Your answer" className="h-10 flex-1 basis-48 bg-background" value={value} onChange={(e) => setValue(e.target.value)} />
      <label className="flex h-10 items-center gap-2 px-1 text-sm"><Switch checked={hidden} onCheckedChange={setHidden} />Private</label>
      <Button type="submit" className="h-10 px-4"><PlusIcon />Add</Button>
    </form>
  )
}

const LOCKED = 'Always private, as it is about you as a person'

function Row({ fact }: { fact: Fact }) {
  // null: show what is saved. A text: what the user is typing.
  const [topic, setTopic] = useState<string | null>(null)
  const [value, setValue] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const locked = !!fact.kind
  const hidden = fact.private !== false

  const save = (part: 'topic' | 'value', typed: string | null, done: (text: null) => void) =>
    attempt(async () => {
      if (typed === null) return
      const text = typed.trim()
      if (text && text !== fact[part]) {
        await changeFacts((facts: Fact[]) => editFact(facts, fact.id, { [part]: text }, { topic: fact.topic, value: fact.value, [part]: text }))
        sortOut()
      }
      done(null)
      if (!text) toast('A fact needs a topic and an answer. Use × to remove it.')
    })
  const remove = () =>
    attempt(async () => {
      await changeFacts((facts: Fact[]) => facts.filter((f) => f.id !== fact.id))
      toast(`Removed “${fact.topic}”.`, { duration: 10_000, action: { label: 'Undo', onClick: () => void attempt(() => putBack([fact])) } })
    })
  const change = (on: boolean) => void attempt(() => setPrivate(fact.id, on))
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 p-2 [contain-intrinsic-size:auto_3.5rem] [content-visibility:auto] sm:grid-cols-[2fr_3fr_auto_auto]">
      <Input
        aria-label="Topic"
        className="h-9 border-transparent bg-transparent font-medium hover:border-input dark:bg-transparent"
        value={topic ?? fact.topic}
        onChange={(e) => setTopic(e.target.value)}
        onBlur={() => save('topic', topic, setTopic)}
      />
      <Textarea
        aria-label={`Answer to ${fact.topic}`}
        rows={1}
        className="col-start-1 min-h-9 resize-none sm:row-start-1 border-transparent bg-transparent py-1.5 hover:border-input sm:col-start-2 dark:bg-transparent"
        value={value ?? fact.value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => save('value', value, setValue)}
      />
      <label className="col-start-1 flex items-center gap-2 px-2.5 text-sm text-muted-foreground sm:col-start-3 sm:row-start-1" title={locked ? LOCKED : hidden ? 'Not sent to AI' : 'AI may use this'}>
        <Switch
          aria-label={`Keep ${fact.topic} private`}
          checked={hidden}
          disabled={locked}
          onCheckedChange={(on) => (!on && fact.maybe_private ? setAsking(true) : change(on))}
        />
        Private
        {locked && <span className="sm:sr-only">({LOCKED.toLowerCase()})</span>}
      </label>
      <Button variant="ghost" size="icon" aria-label={`Remove ${fact.topic}`} className="col-start-2 row-start-1 sm:col-start-4" onClick={remove}><XIcon /></Button>
      <Ask
        open={asking}
        title="Let AI use this fact?"
        text={`“${fact.topic}” looks like a question about you as a person, such as gender, age or health. AI would see it when a form is filled in.`}
        yes="Let AI use it"
        no="Keep it private"
        onYes={() => { setAsking(false); change(false) }}
        onNo={() => setAsking(false)}
      />
    </li>
  )
}

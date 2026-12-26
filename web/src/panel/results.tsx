// The lists that show what happened to each field: drafts, left for the user, filled in, and kept.
import { page } from '@extension/panel/page.js'
import { ChevronRightIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Action, Actions, Banner, Card, Fold, LogIn, SMALL, usePanel } from '@/panel/parts'

type Field = { id: string; label: string; required?: boolean; section?: string; row?: number; frameId: number; inPage?: string }
type Sentence = { text: string; warning: string; sources: string[] }
type Draft = { text: string; sentences: Sentence[]; open: Sentence[]; confirm: (sentence: Sentence) => Promise<void> }
type Item = { field: Field; answer: string; notes: string[]; actions: Record<string, () => unknown>; draft: Draft | null }

/** The numbers, and one list for each outcome. */
export function Results({ results: { draft, blank, filled, kept } }: { results: Record<'draft' | 'blank' | 'filled' | 'kept', Item[]> }) {
  const { warnings, portal, user } = usePanel()
  const undrafted = portal && !user ? blank.filter(({ actions }) => 'Draft this' in actions).length : 0
  const tiles = [[filled, 'filled'], [draft, draft.length === 1 ? 'draft' : 'drafts'], [blank, 'for you']] as const
  const rows = (items: Item[]) => <ul className="divide-y">{items.map((item) => <Entry key={item.field.id} item={item} />)}</ul>
  return (
    <section id="results" className="grid gap-3 *:min-w-0">
      <div className="grid grid-cols-3 gap-2" aria-hidden>
        {tiles.map(([items, name]) => <Card key={name} className="px-3 py-2.5"><b className="block text-2xl leading-tight font-semibold">{items.length}</b><span className={SMALL}>{name}</span></Card>)}
      </div>
      <p className={SMALL}>Check everything before you submit. ApplyPorter never submits for you.</p>
      {!!warnings && (
        <Banner id="warnings" warn role="status">
          {warnings === 1 ? '1 sentence in your drafts may be made up. Check it before you go on.' : `${warnings} sentences in your drafts may be made up. Check them before you go on.`}
        </Banner>
      )}
      {!!draft.length && (
        <section id="draft" className="space-y-3">
          <h3 className="font-semibold">Drafts to review</h3>
          <p className={SMALL}>Written by AI from your profile. Marked sentences may be made up. The check does not find every mistake, so read each draft in full, also those without a mark.</p>
          <ul className="space-y-2.5">{draft.map((item) => <Entry key={item.field.id} item={item} />)}</ul>
        </section>
      )}
      {!!blank.length && (
        <section id="blank" className="space-y-3">
          <h3 className="font-semibold">Left for you</h3>
          {!!undrafted && (
            <Banner id="drafts-need-login">
              {undrafted === 1 ? 'AI can draft an answer to 1 open question' : `AI can draft answers to ${undrafted} open questions`} if you log in. Then come back and click “Draft this”. <LogIn id="log-in-drafts" />
            </Banner>
          )}
          <Card className="py-0.5">{rows(blank)}</Card>
        </section>
      )}
      {!!filled.length && <Fold card id="filled" title={`Filled in (${filled.length})`}>{rows(filled)}</Fold>}
      {!!kept.length && <Fold card id="kept" title={`Already filled in, not changed (${kept.length})`}>{rows(kept)}</Fold>}
    </section>
  )
}

const CARD = 'grid gap-2 rounded-xl border bg-card p-3.5'

/** A field. A click on its question, or anywhere in a row, goes to the field on the page. */
function Entry({ item: { field, answer, notes, actions, draft } }: { item: Item }) {
  const { label, required, section, row = -1, frameId, inPage } = field
  const title = <span className="font-medium">{section && row >= 0 && `${section} ${row + 1}: `}{label}{required && ' *'}</span>
  return (
    <li data-field={field.id} className={`relative wrap-anywhere ${draft ? CARD : 'py-2.5'} ${draft?.open.length ? 'border-warn/55' : ''}`}>
      {!inPage ? title : (
        <Action title="Go to field" onClick={() => page(frameId, 'show', inPage)}
          className={`w-full justify-between py-0 text-left text-sm whitespace-normal text-foreground no-underline! ${draft ? '' : 'after:absolute after:inset-0'}`}>
          {title}<ChevronRightIcon className="text-muted-foreground" />
        </Action>
      )}
      {draft && <Text draft={draft} />}
      {answer && <p className="whitespace-pre-wrap">{answer}</p>}
      {notes.map((note, i) => <p key={i} className={SMALL}>{note}</p>)}
      {!!Object.keys(actions).length && <Actions of={actions} className="relative w-fit" />}
    </li>
  )
}

/** A draft as it is in the form, with the doubtful sentences marked, and what each sentence is based on. */
function Text({ draft: { text, sentences, open, confirm } }: { draft: Draft }) {
  const parts: ReactNode[] = []
  let rest = text
  for (const sentence of open) {
    const words = sentence.text.trim()
    const at = rest.indexOf(words)
    if (at < 0) continue
    parts.push(rest.slice(0, at), <mark key={parts.length} className="rounded-[3px] bg-warn/24 box-decoration-clone px-0.5 text-inherit">{words}</mark>)
    rest = rest.slice(at + words.length)
  }
  const based = sentences.filter((s) => s.sources.length && text.includes(s.text.trim()))
  return (
    <>
      <p className="whitespace-pre-wrap">{parts}{rest}</p>
      {open.map((sentence) => <div key={sentence.text} className="warning text-[13px] text-warn">{sentence.warning}. <Actions of={{ 'It’s true': () => confirm(sentence) }} /></div>)}
      {!!based.length && (
        <Fold title="What each sentence is based on" className={SMALL}>
          <ul className="space-y-1.5">{based.map((s, i) => <li key={i}>“{s.text.trim()}” ← {s.sources.join(' | ')}</li>)}</ul>
        </Fold>
      )}
    </>
  )
}

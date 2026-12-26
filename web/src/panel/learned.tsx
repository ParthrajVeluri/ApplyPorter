// What was learned from the user's answers, and the questions about those that are unclear.
import { chooseLearned, tickLearned } from '@extension/panel/learning.js'
import { mapValues } from 'es-toolkit'
import type { Fact } from '@/lib/profile'
import { Box, PrivateBox } from '@/panel/facts'
import { Actions } from '@/panel/parts'

type Entry = { key: number; seen: { id: string; label: string }; text: string; actions: Record<string, unknown>; fact?: string; box?: boolean; why?: string }

/** One entry for each answer, with the buttons that settle it. */
export function Learned({ entries, facts }: { entries: Entry[]; facts: Fact[] }) {
  return (
    <ul className="space-y-2.5">
      {entries.map((entry) => {
        const fact = facts.find((f) => f.id === entry.fact)
        return (
          <li key={entry.key} data-field={entry.seen.id} className="grid gap-2 rounded-xl border bg-card p-3.5 wrap-anywhere">
            <p className="font-medium">{entry.seen.label}</p>
            <p className="whitespace-pre-wrap">{entry.text}</p>
            {fact && <PrivateBox fact={fact} />}
            {entry.box !== undefined && <Box on={entry.box} why={entry.why} onChange={(on) => tickLearned(entry, on)} />}
            {!!Object.keys(entry.actions).length && <Actions of={mapValues(entry.actions, (_, name) => () => chooseLearned(entry, name))} />}
          </li>
        )
      })}
    </ul>
  )
}

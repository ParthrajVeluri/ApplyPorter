// Finds facts that mean the same or are not used any more. Nothing changes without a click.
import { changeFacts, findTidy, mergePair, noteUse, putBack } from '@shared/facts.js'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { attempt } from '@/lib/attempt'
import type { Fact } from '@/lib/profile'

type Found = { similar: [Fact, Fact][]; unused: Fact[] }

export default function Tidy() {
  const [done, setDone] = useState<string[]>([]) // what the user decided on
  const find = useMutation({ mutationFn: findTidy as () => Promise<Found>, onError: (error) => toast.error(error.message) })
  const finish = (key: string) => setDone((keys) => [...keys, key])

  // Makes a change, and offers to undo it.
  const decide = (key: string, text: string, before: Fact[], change: (facts: Fact[]) => Fact[]) =>
    attempt(async () => {
      await changeFacts(change)
      finish(key)
      toast(text, { duration: 10_000, action: { label: 'Undo', onClick: () => void attempt(() => putBack(before)) } })
    })
  const keyOf = (facts: Fact[]) => facts.map((f) => f.id).join(' ')
  const similar = find.data?.similar.filter((pair) => !done.includes(keyOf(pair)) && !pair.some((f) => done.includes(f.id))) ?? []
  const unused = find.data?.unused.filter((fact) => !done.includes(fact.id)) ?? []
  return (
    <section className="rounded-xl border p-4" aria-label="Tidy up">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex-1 basis-60 text-sm text-muted-foreground">You have many facts. A short list is easier to keep right.</p>
        <Button variant="outline" disabled={find.isPending} onClick={() => { setDone([]); find.mutate() }}>Tidy up</Button>
      </div>
      {find.isSuccess && !similar.length && !unused.length && <p className="mt-3 text-sm">Nothing to tidy up.</p>}
      <ul className="divide-y text-sm">
        {similar.map((pair) => (
          <li key={keyOf(pair)} className="space-y-2 py-4">
            <p>Do these mean the same?</p>
            {pair.map((fact, i) => (
              <div key={fact.id} className="flex items-center justify-between gap-3">
                <p className="min-w-0 wrap-anywhere">{fact.topic}: {fact.value}</p>
                <Button
                  variant="outline"
                  onClick={() => {
                    const other = pair[1 - i]
                    void decide(other.id, `Kept “${fact.topic}”.`, pair, (facts) => mergePair(facts, fact.id, other.id))
                  }}
                >
                  Keep only this
                </Button>
              </div>
            ))}
            <Button variant="ghost" onClick={() => finish(keyOf(pair))}>Keep both</Button>
          </li>
        ))}
        {unused.map((fact) => (
          <li key={fact.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <p className="min-w-0 flex-1 basis-60 wrap-anywhere">Not used for 6 months: {fact.topic}: {fact.value}</p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => decide(fact.id, `Removed “${fact.topic}”.`, [fact], (facts) => facts.filter((f) => f.id !== fact.id))}>Remove</Button>
              <Button variant="ghost" onClick={() => attempt(async () => { await noteUse(new Set([fact.id])); finish(fact.id) })}>Keep</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

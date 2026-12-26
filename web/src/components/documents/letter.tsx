// The cover letter, as it was written. Sentences that may be made up are listed; the user decides.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { Tailored } from '@/lib/documents/store'

type Props = { doc: Tailored; busy: boolean; onChange: (change: Partial<Tailored>) => void; onWhy: (why: string) => void }

export function Letter({ doc, busy, onChange, onWhy }: Props) {
  const [why, setWhy] = useState(doc.why ?? '')
  const open = doc.sentences.filter((s) => s.warning && doc.letter.includes(s.text.trim()))
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Written by AI from your profile. The check does not find every mistake, so read the whole letter. Your name and contact
        details are added in the finished file.
      </p>
      <form className="space-y-3 rounded-xl border p-4 text-sm" onSubmit={(e) => { e.preventDefault(); onWhy(why.trim()) }}>
        <label className="block space-y-1.5">
          <span className="font-medium">Why do you want this job?</span>
          <span className="block text-muted-foreground">
            This makes the biggest difference to a letter, and AI must not make it up. One or two sentences of your own are enough: something
            you noticed, tried or care about that has to do with this work.
          </span>
          <Textarea rows={2} maxLength={600} value={why} placeholder="When I planned routes for six shops, I saw how much a good forecast changes. I want to do that for a whole city." onChange={(e) => setWhy(e.target.value)} />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="outline" disabled={busy || !why.trim() || why.trim() === doc.why}>{busy ? 'Writing…' : 'Write the letter with this'}</Button>
          <span className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">It is sent to OpenAI with your profile and the job. It replaces the letter below, also what you changed in it.</span>
        </div>
      </form>
      {!!open.length && (
        <section aria-label="To check" className="rounded-xl border border-interviewing/40 p-4 text-sm">
          <h3 className="font-medium">{open.length === 1 ? '1 sentence' : `${open.length} sentences`} to check</h3>
          <ul className="mt-2 space-y-3">
            {open.map((s) => (
              <li key={s.text}>
                <p className="wrap-anywhere">{s.text}</p>
                <p className="mt-0.5 text-xs text-interviewing">{s.warning}</p>
                {!!s.sources.length && <p className="mt-0.5 text-xs text-muted-foreground wrap-anywhere">{s.sources.join(' · ')}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <Textarea aria-label="Cover letter" className="min-h-96 leading-relaxed" value={doc.letter} onChange={(e) => onChange({ letter: e.target.value })} />
    </div>
  )
}

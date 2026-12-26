// Asks for something that no file says yet. The answer goes into the user's notes, which every later resume can use.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { attempt } from '@/lib/attempt'
import { addNote } from '@/lib/knowledge'

export function NoteForm({ about, question, example, focus, onAdded }: { about: string; question: string; example: string; focus?: boolean; onAdded: () => void }) {
  const [text, setText] = useState('')
  const add = () => attempt(async () => { await addNote(`${about}: ${text.trim()}`); onAdded() })
  return (
    <form className="flex flex-wrap items-end gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); void add() }}>
      <label className="min-w-0 flex-1 basis-72 space-y-1.5">
        <span>{question}</span>
        <Input autoFocus={focus} value={text} placeholder={example} onChange={(e) => setText(e.target.value)} />
      </label>
      <Button type="submit" variant={focus ? 'default' : 'outline'} disabled={!text.trim()}>Add to my notes</Button>
    </form>
  )
}

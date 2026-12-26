// "I submitted this": what will be added to the user's applications, for them to correct first.
import { addJob, checkJob } from '@extension/panel/submitted.js'
import { guard } from '@extension/panel/state.js'
import { mapValues } from 'es-toolkit'
import type { FormEvent } from 'react'
import { TextField } from '@/components/text-field'
import { Button } from '@/components/ui/button'
import { Action, Card, LogIn, SMALL, usePanel } from '@/panel/parts'

type Job = Record<'company' | 'title' | 'link' | 'applied_on', string>
type Same = { id: number; title: string; company: string }

/** The button, then the form, then what was added. */
export function Submitted({ button, done, job, same, openPortal }: { button?: boolean; done?: string; job?: Job; same?: Same; openPortal: (path: string) => unknown }) {
  const { user } = usePanel()
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const typed = new FormData(event.currentTarget)
    void guard(addJob)(mapValues(job!, (_, name) => String(typed.get(name)).trim()))
  }
  const field = (name: keyof Job, label: string) => ({ id: `job-${name}`, name, label, defaultValue: job![name], maxLength: 200, required: true })
  return (
    <Card id="submitted" className="space-y-1.5">
      <h3 className="font-semibold">After you submit</h3>
      <p id="submitted-done" className={SMALL} role="status">{done}</p>
      {button && !user && <p className={SMALL}>Log in to keep a list of your applications. <LogIn id="log-in-list" /></p>}
      {button && user && <Action id="submitted-start" variant="outline" className="w-full" onClick={checkJob}>I submitted this</Action>}
      {job && (
        <form id="submitted-form" className="grid gap-3" onSubmit={add}>
          <TextField {...field('company', 'Company')} autoFocus={!job.company} />
          <TextField {...field('title', 'Job title')} />
          <TextField {...field('link', 'Link')} type="url" maxLength={2000} required={false} />
          <TextField {...field('applied_on', 'Date applied')} type="date" />
          {same && <p id="submitted-same" className="text-[12.5px]" role="alert">This link is in your list already: {same.title} at {same.company}. <Action onClick={() => openPortal(`/?open=${same.id}`)}>Open it</Action></p>}
          <Button id="submitted-add" type="submit" autoFocus={!!job.company} className="h-[46px] rounded-xl text-[15px]">{same ? 'Add it anyway' : 'Add to my applications'}</Button>
        </form>
      )}
    </Card>
  )
}

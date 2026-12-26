// The fields of an application, for adding a new one and for changing one.
import { zodResolver } from '@hookform/resolvers/zod'
import type { ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { TextField } from '@/components/text-field'
import type { Application } from '@/lib/api'
import { today } from '@/lib/dates'

const name = (what: string) => z.string().trim().min(1, `Enter the ${what}.`).max(200, 'Use at most 200 characters.')
const Entered = z.object({
  company: name('company'),
  title: name('job title'),
  link: z
    .string()
    .trim()
    // People paste "company.com/jobs/1" as well.
    .transform((text) => (text && !text.includes('://') ? `https://${text}` : text))
    .pipe(z.union([z.literal(''), z.url({ protocol: /^https?$/, hostname: /\./, error: 'Enter a web address, or leave this empty.' }).max(2000, 'This link is too long.')])),
  applied_on: z.iso.date('Enter the date.'),
})
export type Entered = z.output<typeof Entered>

export function ApplicationForm({ application, onSave, children }: {
  application?: Application
  onSave: (entered: Entered) => unknown
  /** The buttons. `dirty`: whether anything was changed. */
  children: (state: { dirty: boolean; busy: boolean }) => ReactNode
}) {
  const { register, handleSubmit, formState: { errors, isDirty, isSubmitting } } = useForm({
    resolver: zodResolver(Entered),
    values: {
      company: application?.company ?? '',
      title: application?.title ?? '',
      link: application?.link ?? '',
      applied_on: application?.applied_on ?? today(),
    },
    resetOptions: { keepDirtyValues: true },
  })
  return (
    <form onSubmit={handleSubmit((entered) => onSave(entered))} noValidate className="space-y-4">
      <TextField id="company" label="Company" autoComplete="off" error={errors.company?.message} {...register('company')} />
      <TextField id="title" label="Job title" autoComplete="off" error={errors.title?.message} {...register('title')} />
      <TextField id="link" type="url" inputMode="url" label={<>Link <span className="font-normal text-muted-foreground">optional</span></>} autoComplete="off" placeholder="https://" error={errors.link?.message} {...register('link')} />
      <TextField id="applied_on" type="date" label="Date applied" error={errors.applied_on?.message} {...register('applied_on')} />
      {children({ dirty: isDirty, busy: isSubmitting })}
    </form>
  )
}

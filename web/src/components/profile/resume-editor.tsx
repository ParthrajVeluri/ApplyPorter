// Corrects what was read from the resume. Parts of resume.json that are not shown here are kept.
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useController, useFieldArray, useForm, useWatch, type Control, type FieldValues } from 'react-hook-form'
import { useBlocker } from 'react-router'
import { toast } from 'sonner'
import { Ask } from '@/components/profile/parts'
import { blank, CONTACT, isBlank, SECTIONS, type Part } from '@/components/profile/sections'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/attempt'
import { saveResume, type Resume } from '@/lib/profile'

type Fields = Control<FieldValues>

export function ResumeEditor({ resume, onDirty }: { resume: Resume; onDirty: (dirty: boolean) => void }) {
  const { control, handleSubmit, reset, formState: { isDirty, isSubmitting } } = useForm<FieldValues>({ defaultValues: resume })
  const [round, setRound] = useState(0) // rises when changes are discarded, to show the old texts again
  const blocker = useBlocker(({ currentLocation, nextLocation }) => isDirty && currentLocation.pathname !== nextLocation.pathname)

  useEffect(() => {
    onDirty(isDirty)
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    if (isDirty) window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [isDirty, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])

  const save = handleSubmit((values) =>
    attempt(async () => {
      const next = { ...values } as Resume
      for (const { name } of SECTIONS) {
        if (Array.isArray(next[name])) next[name] = next[name].filter((entry) => !isBlank(entry))
      }
      if (!(await saveResume(next))) return
      reset(next)
      toast.success('Resume saved.')
    }),
  )
  return (
    <form onSubmit={save} className="space-y-8" aria-label="Resume">
      <div key={round} className="space-y-8">
        <Group title="Contact"><Parts control={control} parts={CONTACT} at="contact" /></Group>
        <Group title="Summary"><One bare control={control} name="summary" part={{ name: 'summary', label: 'Summary', kind: 'long' }} /></Group>
        {SECTIONS.map((section) => <Entries key={section.name} control={control} {...section} />)}
        <Group title="Skills"><One bare control={control} name="skills" part={{ name: 'skills', label: 'Skills', kind: 'list' }} /></Group>
      </div>
      {isDirty && (
        <div className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-xl border bg-popover p-3 pl-4 shadow-lg">
          <p className="text-sm">Unsaved changes</p>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="lg" onClick={() => { reset(); setRound(round + 1) }}>Discard</Button>
            <Button type="submit" size="lg" disabled={isSubmitting}>Save resume</Button>
          </div>
        </div>
      )}
      <Ask
        open={blocker.state === 'blocked'}
        title="Leave without saving?"
        text="Your changes to the resume are not saved yet."
        yes="Leave"
        no="Stay"
        onYes={() => blocker.proceed?.()}
        onNo={() => blocker.reset?.()}
      />
    </form>
  )
}

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section aria-label={title}>
    <h3 className="mb-3 font-medium">{title}</h3>
    {children}
  </section>
)

const Parts = ({ control, parts, at }: { control: Fields; parts: Part[]; at: string }) => (
  <div className="grid gap-4 sm:grid-cols-2">
    {parts.map((part) => <One key={part.name} control={control} name={`${at}.${part.name}`} part={part} />)}
  </div>
)

/** One field. Empty means unknown, which the file writes as null. `bare`: the heading above names it already. */
function One({ control, name, part, bare }: { control: Fields; name: string; part: Part; bare?: boolean }) {
  const id = useId()
  const { field } = useController({ control, name })
  const [lines, setLines] = useState(() => (Array.isArray(field.value) ? field.value.join('\n') : ''))
  if (part.kind === 'list') {
    return (
      <Field className="sm:col-span-full">
        <FieldLabel htmlFor={id}><span className={bare ? 'sr-only' : undefined}>{part.label}</span> <span className="font-normal text-muted-foreground">one per line</span></FieldLabel>
        <Textarea
          id={id}
          ref={field.ref}
          value={lines}
          onBlur={field.onBlur}
          onChange={({ target }) => {
            setLines(target.value)
            field.onChange(target.value.split('\n').map((line) => line.trim()).filter(Boolean))
          }}
        />
      </Field>
    )
  }
  const shared = {
    id, ref: field.ref, value: field.value ?? '', onBlur: field.onBlur,
    onChange: ({ target }: { target: { value: string } }) => field.onChange(target.value || (part.needed ? '' : null)),
  }
  return (
    <Field className={part.kind === 'long' ? 'sm:col-span-full' : undefined}>
      <FieldLabel htmlFor={id} className={bare ? 'sr-only' : undefined}>{part.label}</FieldLabel>
      {part.kind === 'long' ? <Textarea {...shared} /> : <Input className="h-10" autoComplete="off" {...shared} />}
    </Field>
  )
}

/** A list, such as all jobs. Each entry opens to be edited. */
function Entries({ control, name, title, one, heads, parts }: { control: Fields } & (typeof SECTIONS)[number]) {
  const { fields, prepend, remove, move } = useFieldArray({ control, name })
  const [open, setOpen] = useState<string[]>([])
  const [added, setAdded] = useState(false)
  if (added && fields[0]) { // a new entry opens at once
    setAdded(false)
    setOpen([...open, fields[0].id])
  }
  return (
    <section aria-label={title}>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-medium">{title}</h3>
        <Button type="button" variant="ghost" onClick={() => { prepend(blank(parts), { shouldFocus: false }); setAdded(true) }}>
          <PlusIcon />Add {one}
        </Button>
      </div>
      {!!fields.length && (
        <Accordion type="multiple" value={open} onValueChange={setOpen} className="rounded-xl border">
          {fields.map(({ id }, i) => (
            <AccordionItem key={id} value={id}>
              <AccordionTrigger className="px-4 py-3"><Head control={control} at={`${name}.${i}`} heads={heads} one={one} /></AccordionTrigger>
              <AccordionContent className="h-auto space-y-4 px-4 pt-1 pb-4">
                <Parts control={control} parts={parts} at={`${name}.${i}`} />
                <div className="flex justify-end gap-1">
                  <Button type="button" variant="ghost" size="icon" aria-label="Move up" disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUpIcon /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Move down" disabled={i === fields.length - 1} onClick={() => move(i, i + 1)}><ArrowDownIcon /></Button>
                  <Button type="button" variant="ghost" onClick={() => remove(i)}><Trash2Icon />Remove</Button>
                </div>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      )}
    </section>
  )
}

function Head({ control, at, heads, one }: { control: Fields; at: string; heads: string[]; one: string }) {
  const texts: unknown[] = useWatch({ control, name: heads.map((head) => `${at}.${head}`) })
  const [first, ...rest] = texts.filter(Boolean) as string[]
  return (
    <span className="min-w-0 wrap-anywhere">
      {first ?? `New ${one}`}
      {!!rest.length && <span className="font-normal text-muted-foreground"> {rest.join(', ')}</span>}
    </span>
  )
}

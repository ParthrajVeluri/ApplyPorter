// The frame of the pages for logging in: one narrow column, and a field with its label and error.
import type { ComponentProps, ReactNode } from 'react'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

export function CardPage({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 px-5 py-12">
      <img src="/icon.svg" alt="ApplyPorter" className="size-10 rounded-xl" />
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {text && <p className="text-muted-foreground">{text}</p>}
      </div>
      {children}
    </main>
  )
}

export function TextField({ label, error, id, ...props }: ComponentProps<'input'> & { label: ReactNode; error?: string; id: string }) {
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} className="h-10" aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} {...props} />
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  )
}

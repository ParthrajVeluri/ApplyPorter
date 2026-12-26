// A field with its label, and below it what is wrong with it.
import type { ComponentProps, ReactNode } from 'react'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

export function TextField({ label, error, id, ...props }: ComponentProps<'input'> & { label: ReactNode; error?: string; id: string }) {
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} className="h-10" aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} {...props} />
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </Field>
  )
}

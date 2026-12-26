// The pages for logging in: one narrow column, and a form that says below a field what is wrong with it.
import { zodResolver } from '@hookform/resolvers/zod'
import type { ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { TextField } from '@/components/text-field'
import { Button } from '@/components/ui/button'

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

export const EMAIL = z.email('Enter your email address.')
export const NEW_PASSWORD = z.string().min(8, 'Use at least 8 characters.').max(72, 'Use at most 72 characters.')

type Entered = { email: string; password: string }

/** Asks for what `checks` names: an email address, a password or both. `onSave` returns what went wrong, if anything. */
export function EntryForm({ checks, password, username, button, onSave }: {
  checks: { email?: z.ZodType<string, string>; password?: z.ZodType<string, string> }
  password?: { label: string; autoComplete: string }; username?: string; button: string
  onSave: (entered: Entered) => Promise<string | void>
}) {
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<Entered>({
    resolver: zodResolver(z.object({ email: checks.email ?? z.string(), password: checks.password ?? z.string() })),
    defaultValues: { email: '', password: '' },
  })
  const submit = handleSubmit(async (entered) => {
    const problem = await onSave(entered)
    if (problem) setError(checks.password ? 'password' : 'email', { message: problem })
  })
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {username && <input type="email" autoComplete="username" value={username} readOnly hidden />}
      {checks.email && <TextField id="email" type="email" label="Email" autoComplete="email" error={errors.email?.message} {...register('email')} />}
      {password && <TextField id="password" type="password" error={errors.password?.message} {...password} {...register('password')} />}
      <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>{button}</Button>
    </form>
  )
}

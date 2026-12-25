// Ask for a link to choose a new password.
import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { z } from 'zod'
import { CardPage, TextField } from '@/components/card-page'
import { Button } from '@/components/ui/button'
import { auth, explain } from '@/lib/auth'

const Entered = z.object({ email: z.email('Enter your email address.') })

export default function Forgot() {
  const [sent, setSent] = useState(false)
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(Entered),
    defaultValues: { email: '' },
  })
  const submit = handleSubmit(async ({ email }) => {
    const { error } = await auth.resetPasswordForEmail(email)
    if (error) setError('email', { message: explain(error) })
    else setSent(true)
  })
  const back = <Link className="text-sm text-link hover:underline" to="/login">Back to login</Link>
  if (sent) return <CardPage title="Check your email" text="If there is an account with this address, we sent it a link to choose a new password.">{back}</CardPage>
  return (
    <CardPage title="Forgot your password?" text="Enter your email, and we will send you a link to choose a new one.">
      <form onSubmit={submit} noValidate className="space-y-4">
        <TextField id="email" type="email" label="Email" autoComplete="email" error={errors.email?.message} {...register('email')} />
        <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>Send link</Button>
      </form>
      {back}
    </CardPage>
  )
}

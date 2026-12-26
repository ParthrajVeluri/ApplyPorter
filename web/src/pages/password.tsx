// Choose a new password, after opening the link in the email.
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { Navigate, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { CardPage, TextField } from '@/components/card-page'
import { Button } from '@/components/ui/button'
import { auth, explain, useSession } from '@/lib/auth'

const Entered = z.object({ password: z.string().min(8, 'Use at least 8 characters.').max(72, 'Use at most 72 characters.') })

export default function Password() {
  const session = useSession()
  const go = useNavigate()
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(Entered),
    defaultValues: { password: '' },
  })
  const submit = handleSubmit(async ({ password }) => {
    const { error } = await auth.updateUser({ password })
    if (error) return setError('password', { message: explain(error) })
    await auth.signOut({ scope: 'others' }) // whoever knew the old password is out
    toast.success('Your password was changed.')
    await go('/')
  })
  if (session === undefined) return null
  if (!session) return <Navigate to="/forgot" replace />
  return (
    <CardPage title="Choose a new password" text={`For ${session.user.email}. You will be logged out everywhere else.`}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <input type="email" autoComplete="username" value={session.user.email} readOnly hidden />
        <TextField id="password" type="password" label="New password" autoComplete="new-password" error={errors.password?.message} {...register('password')} />
        <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>Save password</Button>
      </form>
    </CardPage>
  )
}

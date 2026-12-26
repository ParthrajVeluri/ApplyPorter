// Log in or create an account, with Google or an email address.
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { CardPage, TextField } from '@/components/card-page'
import { Button } from '@/components/ui/button'
import { FieldSeparator } from '@/components/ui/field'
import { auth, explain, googleIsOn } from '@/lib/auth'

const email = z.email('Enter your email address.')
const Known = z.object({ email, password: z.string().min(1, 'Enter your password.') })
const New = z.object({ email, password: z.string().min(8, 'Use at least 8 characters.').max(72, 'Use at most 72 characters.') })

export default function Login({ isNew = false }: { isNew?: boolean }) {
  const [sentTo, setSentTo] = useState('')
  const google = useQuery({ queryKey: ['google'], queryFn: googleIsOn, staleTime: Infinity })
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(isNew ? New : Known),
    defaultValues: { email: '', password: '' },
  })

  const submit = handleSubmit(async (entered) => {
    const { error } = isNew ? await auth.signUp(entered) : await auth.signInWithPassword(entered)
    if (error?.code === 'email_not_confirmed') await auth.resend({ type: 'signup', email: entered.email })
    if (error) setError('password', { message: explain(error) })
    // The same reply for an address that is already known, so that this page does not say who has an account.
    else if (isNew) setSentTo(entered.email)
  })

  const withGoogle = async () => {
    const { error } = await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } })
    if (error) toast.error(explain(error))
  }

  if (sentTo) {
    return (
      <CardPage title="Check your email" text={<>We sent a link to <b className="font-medium text-foreground">{sentTo}</b>. Open it to confirm your account.</>}>
        <p className="text-sm text-muted-foreground">Nothing there? Look in your spam folder. If you already have an account, <Link className="text-link hover:underline" to="/login">log in</Link>.</p>
      </CardPage>
    )
  }
  return (
    <CardPage title={isNew ? 'Create your account' : 'Welcome back'} text={isNew ? 'Keep track of every job you apply for.' : 'Log in to see your applications.'}>
      {google.data && (
        <>
          <Button variant="outline" className="h-10" onClick={withGoogle}><GoogleLogo />Continue with Google</Button>
          <FieldSeparator>or</FieldSeparator>
        </>
      )}
      <form onSubmit={submit} noValidate className="space-y-4">
        <TextField id="email" type="email" label="Email" autoComplete="email" error={errors.email?.message} {...register('email')} />
        <TextField id="password" type="password" label="Password" autoComplete={isNew ? 'new-password' : 'current-password'} error={errors.password?.message} {...register('password')} />
        <Button type="submit" className="h-10 w-full" disabled={isSubmitting}>{isNew ? 'Create account' : 'Log in'}</Button>
      </form>
      <div className="flex justify-between text-sm text-muted-foreground">
        {isNew
          ? <span>Have an account? <Link className="text-link hover:underline" to="/login">Log in</Link></span>
          : <><Link className="text-link hover:underline" to="/signup">Create an account</Link><Link className="hover:underline" to="/forgot">Forgot password?</Link></>}
      </div>
    </CardPage>
  )
}

const GoogleLogo = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.500-.2-2.200H12v4.200h5.900a5 5 0 0 1-2.200 3.300v2.800h3.600c2-1.900 3.300-4.700 3.300-8.100z" />
    <path fill="#34A853" d="M12 23c3 0 5.500-1 7.300-2.700l-3.600-2.800c-1 .7-2.200 1.100-3.700 1.100-2.900 0-5.300-1.900-6.200-4.500H2.200v2.800A11 11 0 0 0 12 23z" />
    <path fill="#FBBC05" d="M5.800 14.100a6.600 6.600 0 0 1 0-4.200V7.100H2.200a11 11 0 0 0 0 9.800z" />
    <path fill="#EA4335" d="M12 5.400c1.600 0 3.100.6 4.200 1.600l3.200-3.200A11 11 0 0 0 2.200 7.100l3.600 2.800C6.700 7.300 9.100 5.400 12 5.400z" />
  </svg>
)

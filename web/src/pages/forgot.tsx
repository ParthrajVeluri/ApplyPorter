// Ask for a link to choose a new password.
import { useState } from 'react'
import { Link } from 'react-router'
import { CardPage, EMAIL, EntryForm } from '@/components/card-page'
import { auth, explain } from '@/lib/auth'

export default function Forgot() {
  const [sent, setSent] = useState(false)
  const send = async ({ email }: { email: string }) => {
    const { error } = await auth.resetPasswordForEmail(email)
    if (error) return explain(error)
    setSent(true)
  }
  const back = <Link className="text-sm text-link hover:underline" to="/login">Back to login</Link>
  if (sent) return <CardPage title="Check your email" text="If there is an account with this address, we sent it a link to choose a new password.">{back}</CardPage>
  return (
    <CardPage title="Forgot your password?" text="Enter your email, and we will send you a link to choose a new one.">
      <EntryForm checks={{ email: EMAIL }} button="Send link" onSave={send} />
      {back}
    </CardPage>
  )
}

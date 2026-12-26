// Choose a new password, after opening the link in the email.
import { useQuery } from '@tanstack/react-query'
import { Navigate, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { CardPage, EntryForm, NEW_PASSWORD } from '@/components/card-page'
import { auth, explain, handOver } from '@/lib/auth'

export default function Password() {
  // The link in the email logged this tab in. Our server gets that login once the password is saved.
  const { data: session } = useQuery({ queryKey: ['recovery'], queryFn: async () => (await auth.getSession()).data.session, staleTime: 0, gcTime: 0 })
  const go = useNavigate()
  const change = async ({ password }: { password: string }) => {
    const { error } = await auth.updateUser({ password })
    if (error) return explain(error)
    await auth.signOut({ scope: 'others' }) // whoever knew the old password is out
    await handOver(session!)
    toast.success('Your password was changed.')
    await go('/')
  }
  if (session === undefined) return null
  if (!session) return <Navigate to="/forgot" replace />
  return (
    <CardPage title="Choose a new password" text={`For ${session.user.email}. You will be logged out everywhere else.`}>
      <EntryForm checks={{ password: NEW_PASSWORD }} password={{ label: 'New password', autoComplete: 'new-password' }} username={session.user.email} button="Save password" onSave={change} />
    </CardPage>
  )
}

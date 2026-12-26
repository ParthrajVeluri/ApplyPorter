// Where the links in our emails lead. Each works once.
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, useSearchParams } from 'react-router'
import { CardPage } from '@/components/card-page'
import { auth, explain } from '@/lib/auth'

export default function Confirm() {
  const [parts] = useSearchParams()
  const token = parts.get('token_hash') ?? ''
  const type = parts.get('type') === 'recovery' ? 'recovery' : 'email'
  // As a query, it runs only once, even if the page is drawn twice.
  const { data, error } = useQuery({
    queryKey: ['confirm', token],
    queryFn: async () => {
      const { error } = await auth.verifyOtp({ token_hash: token, type })
      if (error) throw new Error(explain(error))
      return true
    },
    staleTime: Infinity,
    retry: false,
  })
  if (data) return <Navigate to={type === 'recovery' ? '/password' : '/'} replace />
  if (!error) return <CardPage title="One moment…" />
  return (
    <CardPage title="This link does not work" text={error.message}>
      <p className="text-sm">
        <Link className="text-link hover:underline" to={type === 'recovery' ? '/forgot' : '/login'}>
          {type === 'recovery' ? 'Ask for a new link' : 'Log in, and we will send a new link if you need one'}
        </Link>
      </p>
    </CardPage>
  )
}

// The login. Supabase checks the password, and our server then keeps the login in cookies that no script can
// read. The extension uses the same ones, so this is the login for both.
import { AuthClient } from '@supabase/auth-js'
import { useQuery } from '@tanstack/react-query'
import { api, queries, SESSION } from './api'
import type { components } from './api-types'
import { attempt } from './attempt'

type Person = components['schemas']['Person']
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = import.meta.env
const STORAGE_KEY = 'applyporter-login'
localStorage.removeItem(STORAGE_KEY) // from when the portal kept the login itself

// It keeps a login only until our server has it, or while a new password is chosen.
export const auth = new AuthClient({
  url: `${SUPABASE_URL}/auth/v1`,
  headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
  storage: sessionStorage,
  storageKey: STORAGE_KEY,
  flowType: 'pkce',
  autoRefreshToken: false, // only our server does that, as each renewal ends the tokens before it
  persistSession: true,
  detectSessionInUrl: true,
})
auth.onAuthStateChange(async (event, session) => {
  if (event === 'SIGNED_IN' && session && location.pathname !== '/password') await attempt(() => handOver(session))
})

/** Gives a new login to our server. */
export async function handOver({ access_token, refresh_token }: components['schemas']['Session']) {
  sessionStorage.removeItem(STORAGE_KEY)
  note((await api.POST('/session', { body: { access_token, refresh_token } })).data!)
}

/** Logs out of the portal and the extension. */
export async function logOut() {
  await api.DELETE('/session')
  note(null)
}

// Notes who is logged in. Nobody may see what was loaded for someone else.
function note(now: Person | null) {
  const before = queries.getQueryData<Person | null>(SESSION)
  if (before && before.id !== now?.id) queries.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== SESSION[0] })
  queries.setQueryData(SESSION, now)
  return now
}

/** Who is logged in: undefined until the server answered, null for nobody. Asked again when the user comes
 * back to the page, as they may have logged out in the extension or in another tab. */
export const useSession = () =>
  useQuery({
    queryKey: SESSION,
    queryFn: async () => {
      const reply = await fetch('/api/session')
      if (!reply.ok && reply.status !== 401) throw new Error('The server cannot be reached.')
      return note(reply.ok ? await reply.json() : null)
    },
    staleTime: 0,
    throwOnError: (_, query) => query.state.data === undefined,
  }).data

/** Whether Google login is switched on in Supabase. */
export async function googleIsOn(): Promise<boolean> {
  const reply = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY } })
  return reply.ok && Boolean((await reply.json()).external?.google)
}

const PLAIN: Record<string, string> = {
  invalid_credentials: 'The email or password is not right.',
  email_not_confirmed: 'Confirm your email first. We sent you a link.',
  weak_password: 'Choose a longer password that is harder to guess.',
  same_password: 'This is your current password. Choose a new one.',
  otp_expired: 'This link has expired or was used before.',
  over_email_send_rate_limit: 'Too many emails were sent. Wait a few minutes and try again.',
  over_request_rate_limit: 'Too many attempts. Wait a few minutes and try again.',
}

/** What went wrong with a login, in plain words. */
export const explain = (error: { code?: string; status?: number }) =>
  PLAIN[error.code ?? ''] ??
  (error.status ? 'That did not work. Please try again.' : 'The login cannot be reached. Check your connection and try again.')

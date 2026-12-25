// The login, which Supabase handles. It keeps the session in this browser and renews it.
import { AuthClient, type Session } from '@supabase/auth-js'
import { useSyncExternalStore } from 'react'

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = import.meta.env

export const auth = new AuthClient({
  url: `${SUPABASE_URL}/auth/v1`,
  headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
  storageKey: 'applyporter-login',
  flowType: 'pkce',
  autoRefreshToken: true,
  persistSession: true,
  detectSessionInUrl: true,
})

// undefined until the browser's storage was read, null if nobody is logged in.
let session: Session | null | undefined
const listeners = new Set<() => void>()
auth.onAuthStateChange((_, now) => {
  session = now
  listeners.forEach((tell) => tell())
})

/** Who is logged in. The page updates by itself, also after a logout in another tab. */
export const useSession = () =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell)
      return () => void listeners.delete(tell)
    },
    () => session,
  )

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

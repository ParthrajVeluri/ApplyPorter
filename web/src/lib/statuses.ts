// The statuses of an application, in the order in which they are shown.
import type { Status } from './api'

export const STATUSES: { value: Status; label: string; color: string }[] = [
  { value: 'applied', label: 'Applied', color: 'var(--applied)' },
  { value: 'interviewing', label: 'Interviewing', color: 'var(--interviewing)' },
  { value: 'offer', label: 'Offer', color: 'var(--offer)' },
  { value: 'rejected', label: 'Rejected', color: 'var(--rejected)' },
  { value: 'withdrawn', label: 'Withdrawn', color: 'var(--withdrawn)' },
]
export const statusOf = (value: Status) => STATUSES.find((s) => s.value === value)!
export const SOURCES = { manual: 'by you', extension: 'from the extension', gmail: 'from Gmail' }

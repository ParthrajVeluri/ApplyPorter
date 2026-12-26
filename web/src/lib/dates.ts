// Dates in the way the user's own browser writes them.
import { formatISO, parseISO } from 'date-fns'

const short = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const full = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** Today where the user is, as 2027-02-01. */
export const today = () => formatISO(new Date(), { representation: 'date' })
export const fullDate = (date: string) => full.format(parseISO(date))
/** Without the year if it is this one. */
export const shortDate = (date: string) =>
  parseISO(date).getFullYear() === new Date().getFullYear() ? short.format(parseISO(date)) : fullDate(date)

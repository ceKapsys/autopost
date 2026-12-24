const parts = (at: Date, timeZone: string, options: Intl.DateTimeFormatOptions, locale = 'en-GB') =>
  Object.fromEntries(new Intl.DateTimeFormat(locale, { timeZone, ...options }).formatToParts(at).map(p => [p.type, p.value]))

/** Shows a UTC timestamp in the brand's timezone, e.g. "Thu 24 Dec, 8:10 pm". */
export function formatInZone(iso: string, timeZone: string) {
  const p = parts(new Date(iso), timeZone, { weekday: 'short', day: 'numeric', month: 'short' })
  return `${p.weekday} ${p.day} ${p.month}, ${timeInZone(iso, timeZone)}`
}

export function timeInZone(iso: string, timeZone: string) {
  const p = parts(new Date(iso), timeZone, { hour: 'numeric', minute: '2-digit', hour12: true })
  return `${Number(p.hour) || 12}:${p.minute} ${p.dayPeriod?.toLowerCase()}`
}

/** UTC timestamp to "2026-12-24T20:10" on the brand's clock, as date-time inputs use. */
export function toLocal(at: string | Date, timeZone: string) {
  const p = parts(new Date(at), timeZone, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

/** "2026-12-24T20:10" on the brand's clock to a UTC timestamp. */
export function toUtc(local: string, timeZone: string) {
  const wanted = Date.parse(`${local}:00Z`)
  let guess = wanted
  // Two rounds settle the offset, including next to a clock change.
  for (let i = 0; i < 2; i++) guess += wanted - Date.parse(`${toLocal(new Date(guess), timeZone)}:00Z`)
  return new Date(guess).toISOString()
}

/** Calendar days as "2026-12-24" strings, so no timezone can shift them. */
export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()
export const formatDay = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(new Date(`${day}T00:00:00Z`))

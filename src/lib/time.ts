/** Shows a UTC timestamp in the brand's timezone, e.g. "Thu 24 Dec, 8:10 pm". */
export function formatInZone(iso: string, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone, weekday: 'short', day: 'numeric', month: 'short',
      hour: 'numeric', minute: '2-digit', hour12: true,
    }).formatToParts(new Date(iso)).map(x => [x.type, x.value]),
  )
  return `${p.weekday} ${p.day} ${p.month}, ${Number(p.hour) || 12}:${p.minute} ${p.dayPeriod?.toLowerCase()}`
}

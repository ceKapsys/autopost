import { type DragEvent, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { type Brand, BrandScope, useBrand } from '../Brand'
import { run, supabase } from '../lib/supabase'
import { addDays, formatDay, timeInZone, toLocal, toUtc, weekday } from '../lib/time'
import { LOCKED, STATUS, type Target, TARGET_COLUMNS } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { ErrorNote, Loaded, Page } from '../ui'

export function Calendar() {
  return <Page title="Calendar" wide><BrandScope><Grid /></BrandScope></Page>
}

/** Moves a post to another day at the same clock time. */
export const moveToDay = (iso: string, day: string, zone: string) =>
  toUtc(`${day}T${toLocal(iso, zone).slice(11)}`, zone)

function Grid() {
  const brand = useBrand()
  const today = toLocal(new Date(), brand.timezone).slice(0, 10)
  const [view, setView] = useState<'week' | 'month'>('week')
  const [anchor, setAnchor] = useState(today)
  const [note, setNote] = useState<string>()
  const { busy, error, act } = useAction()

  const monthStart = `${anchor.slice(0, 7)}-01`
  const first = view === 'week' ? addDays(anchor, -weekday(anchor)) : addDays(monthStart, -weekday(monthStart))
  const nextMonth = `${addDays(monthStart, 32).slice(0, 7)}-01`
  const count = view === 'week' ? 7 : Math.ceil((Date.parse(nextMonth) - Date.parse(first)) / 86_400_000 / 7) * 7
  const days = Array.from({ length: count }, (_, i) => addDays(first, i))

  const load = useLoad(() => run(supabase.from('post_targets').select(TARGET_COLUMNS)
    .eq('accounts.brand_id', brand.id).neq('status', 'cancelled')
    .gte('scheduled_at', toUtc(`${first}T00:00`, brand.timezone))
    .lt('scheduled_at', toUtc(`${addDays(first, count)}T00:00`, brand.timezone))
    .order('scheduled_at').limit(500).overrideTypes<Target[], { merge: false }>()))
  const { reload } = load
  useEffect(() => { void reload() }, [first, count, reload])

  const move = (id: string, day: string) => act(async () => {
    const t = load.data?.find(x => x.id === id)
    if (!t?.scheduled_at || toLocal(t.scheduled_at, brand.timezone).startsWith(day)) return
    setNote(undefined)
    await run(supabase.from('post_targets')
      .update({ scheduled_at: moveToDay(t.scheduled_at, day, brand.timezone) }).eq('id', id).select('id').single())
    setNote(`Moved to ${formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}.${t.status === 'approved' ? ' It needs approval again.' : ''}`)
    await reload()
  })
  const step = (n: number) => setAnchor(view === 'week' ? addDays(anchor, 7 * n)
    : n > 0 ? nextMonth : `${addDays(monthStart, -1).slice(0, 7)}-01`)

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg max-md:w-full font-semibold">{formatDay(view === 'week' ? first : anchor, { month: 'long', year: 'numeric' })}</h2>
        <div role="group" aria-label="View" className="flex">
          {(['week', 'month'] as const).map(v => (
            <button key={v} className={`btn capitalize first:rounded-r-none last:rounded-l-none ${view === v ? 'btn-primary' : ''}`}
              aria-pressed={view === v} onClick={() => setView(v)}>{v}</button>
          ))}
        </div>
        <button className="btn" aria-label={`Previous ${view}`} onClick={() => step(-1)}>‹</button>
        <button className="btn" onClick={() => setAnchor(today)}>Today</button>
        <button className="btn" aria-label={`Next ${view}`} onClick={() => step(1)}>›</button>
      </div>
      <p className="hidden text-sm text-muted md:block">Drag a post to another day to keep its time and change its date.</p>
      {error && <ErrorNote text={error} />}
      {note && <p role="status" className="rounded-xl bg-wait-soft p-3 text-wait">{note}</p>}
      <Loaded load={load}>
        {targets => (
          <div className={`grid gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-7 ${busy ? 'opacity-60' : ''}`}>
            {days.map(day => (
              <Day key={day} day={day} today={today} brand={brand} drop={id => void move(id, day)}
                outside={view === 'month' && !day.startsWith(anchor.slice(0, 7))} tall={view === 'week'}
                items={targets.filter(t => t.scheduled_at && toLocal(t.scheduled_at, brand.timezone).startsWith(day))} />
            ))}
          </div>
        )}
      </Loaded>
    </>
  )
}

function Day({ day, today, brand, items, outside, tall, drop }: {
  day: string; today: string; brand: Brand; items: Target[]; outside: boolean; tall: boolean; drop: (id: string) => void
}) {
  const [over, setOver] = useState(false)
  const past = day < today
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); drop(e.dataTransfer.getData('text/plain')) }
  return (
    <section aria-label={formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}
      onDragOver={past ? undefined : e => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)} onDrop={past ? undefined : onDrop}
      // In the month view on a phone, only days with something on them are worth a row.
      className={`space-y-1.5 p-2 ${tall ? 'md:min-h-72' : 'md:min-h-28'} ${!tall && !items.length ? 'max-md:hidden' : ''} ${over ? 'bg-brand-soft' : outside ? 'bg-page' : 'bg-card'}`}>
      <header className="flex items-center justify-between text-sm">
        <span className={day === today ? 'font-semibold text-brand' : past || outside ? 'text-muted' : ''}>
          {formatDay(day, { weekday: 'short', day: 'numeric' })}{day === today && ' · today'}
        </span>
        {!past && (
          <Link to={`/compose?day=${day}`} aria-label={`New post on ${formatDay(day, { day: 'numeric', month: 'long' })}`}
            className="-my-2 -mr-2 grid size-11 place-items-center text-lg text-muted">+</Link>
        )}
      </header>
      {items.map(t => (
        <Link key={t.id} to={`/compose/${t.post_id}`} draggable={!LOCKED.includes(t.status)}
          onDragStart={e => e.dataTransfer.setData('text/plain', t.id)}
          className={`block rounded-lg border border-line px-2 py-1.5 text-sm ${STATUS[t.status].style}`}>
          <span className="block font-medium">{timeInZone(t.scheduled_at!, brand.timezone)} · {STATUS[t.status].label}</span>
          <span className="block truncate">{t.accounts.name}</span>
          <span className="line-clamp-2 break-words md:line-clamp-1">{t.posts.title || t.final_text || 'No text'}</span>
        </Link>
      ))}
    </section>
  )
}

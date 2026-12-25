import { cn } from 'cn'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { type DragEvent, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { PillTabs } from '@/components/motion/pill-tabs'
import { PlatformMark } from '@/components/PlatformMark'
import { Button } from '@/components/ui/button'
import { type Brand, BrandScope, useBrand } from '../Brand'
import { run, supabase } from '../lib/supabase'
import { addDays, formatDay, timeInZone, toLocal, toUtc, weekday } from '../lib/time'
import { LOCKED, media, STATUS, type Status, type Target, TARGET_COLUMNS } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Thumb } from '../PostCard'
import { ErrorNote, Loaded, Note, Page } from '../ui'

export function Calendar() {
  return (
    <Page title="Calendar" width="max-w-[1720px]" tools={<Button asChild><Link to="/compose"><Plus aria-hidden />New post</Link></Button>}>
      <BrandScope><Grid /></BrandScope>
    </Page>
  )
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
        <h2 className="mr-auto text-lg font-semibold max-md:w-full">
          {view === 'month' ? formatDay(anchor, { month: 'long', year: 'numeric' })
            : `${formatDay(first, { day: 'numeric', month: 'long' })} to ${formatDay(addDays(first, 6), { day: 'numeric', month: 'long', year: 'numeric' })}`}
        </h2>
        <PillTabs label="View" value={view} onValueChange={v => setView(v as typeof view)} tabs={[{ id: 'week', label: 'Week' }, { id: 'month', label: 'Month' }]} />
        <Button variant="outline" size="icon" className="ml-2" aria-label={`Previous ${view}`} onClick={() => step(-1)}><ChevronLeft /></Button>
        <Button variant="outline" onClick={() => setAnchor(today)}>Today</Button>
        <Button variant="outline" size="icon" aria-label={`Next ${view}`} onClick={() => step(1)}><ChevronRight /></Button>
      </div>
      {error && <ErrorNote text={error} />}
      {note && <Note role="status">{note}</Note>}
      <Loaded load={load}>
        {targets => (
          <div className={cn('grid gap-px overflow-hidden rounded-2xl border border-(--card-edge) bg-border shadow-card transition-opacity md:grid-cols-7', busy && 'opacity-60')}>
            {days.map((day, i) => (
              <Day key={day} day={day} today={today} brand={brand} drop={id => void move(id, day)} named={i < 7}
                outside={view === 'month' && !day.startsWith(anchor.slice(0, 7))} week={view === 'week'}
                items={targets.filter(t => t.scheduled_at && toLocal(t.scheduled_at, brand.timezone).startsWith(day))} />
            ))}
          </div>
        )}
      </Loaded>
      <p className="text-sm text-muted-foreground max-md:hidden">Drag a post to another day to keep its time and change its date.</p>
    </>
  )
}

function Day({ day, today, brand, items, outside, week, named, drop }: {
  day: string; today: string; brand: Brand; items: Target[]; outside: boolean; week: boolean; named: boolean; drop: (id: string) => void
}) {
  const [over, setOver] = useState(false)
  const past = day < today
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); drop(e.dataTransfer.getData('text/plain')) }
  return (
    <section aria-label={formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}
      onDragOver={past ? undefined : e => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)} onDrop={past ? undefined : onDrop}
      className={cn('group/day space-y-2 p-2 transition-colors', week ? 'md:min-h-[calc(100dvh-15rem)]' : 'md:min-h-32',
        // On a phone, only days with something on them or still to come are worth a row.
        (!week || past) && !items.length && 'max-md:hidden', over ? 'bg-stamp-soft' : past || outside ? 'bg-background' : 'bg-card')}>
      <header className="flex min-h-9 items-center gap-1.5 pl-1">
        <span className={cn('text-sm', past || outside ? 'text-muted-foreground' : 'font-medium', !named && 'md:sr-only')}>{formatDay(day, { weekday: 'short' })}</span>
        <span className={cn('text-[15px] font-semibold tabular-nums', day === today ? 'grid size-7 place-items-center rounded-full bg-primary text-primary-foreground' : (past || outside) && 'text-muted-foreground')}>
          {formatDay(day, { day: 'numeric' })}
        </span>
        {!past && (
          <Button asChild variant="ghost" size="icon-sm" className="ml-auto text-muted-foreground md:opacity-0 md:group-hover/day:opacity-100 md:focus-visible:opacity-100">
            <Link to={`/compose?day=${day}`} aria-label={`New post on ${formatDay(day, { day: 'numeric', month: 'long' })}`}><Plus /></Link>
          </Button>
        )}
      </header>
      {items.map(t => <Item key={t.id} target={t} zone={brand.timezone} week={week} />)}
    </section>
  )
}

const DOT: Record<Status, string> = {
  draft: 'border border-dashed border-ink/50', pending_approval: 'border-[1.5px] border-dashed border-wait', approved: 'border-2 border-primary',
  publishing: 'border-2 border-primary', published: 'bg-primary', failed: 'bg-stop', needs_check: 'border-2 border-stop', cancelled: 'border border-ink/30',
}

function Item({ target: t, zone, week }: { target: Target; zone: string; week: boolean }) {
  const first = week ? media(t).find(m => !m.removed_at) : undefined
  const alarm = t.status === 'failed' || t.status === 'needs_check'
  return (
    <Link to={`/compose/${t.post_id}`} title={STATUS[t.status].label} draggable={!LOCKED.includes(t.status)} onDragStart={e => e.dataTransfer.setData('text/plain', t.id)}
      className={cn('block space-y-1 rounded-lg border bg-card p-2 text-sm transition-colors hover:border-ink/35', alarm && 'border-stop/40 bg-stop-soft')}>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', DOT[t.status])} />
        <span className="font-semibold tabular-nums">{timeInZone(t.scheduled_at!, zone)}</span>
        <PlatformMark platform={t.accounts.platform} className="ml-auto size-4" />
      </span>
      {first && <Thumb item={first} className="h-24 w-full rounded-md max-md:h-36" />}
      <span className={cn('break-words', week ? 'line-clamp-3' : 'line-clamp-1')}>{t.posts.title || t.final_text || 'No text'}</span>
      {week && <span className="block truncate text-[13px] text-muted-foreground">{t.accounts.name}</span>}
      <span className={cn('block text-[13px]', t.status === 'pending_approval' ? 'text-wait' : alarm ? 'text-stop' : 'text-muted-foreground', !week && 'md:sr-only')}>{STATUS[t.status].label}</span>
    </Link>
  )
}

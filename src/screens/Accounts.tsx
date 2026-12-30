import { cn } from 'cn'
import { Copy, Plus } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { PlatformMark } from '@/components/PlatformMark'
import { run, supabase } from '../lib/supabase'
import { formatDay, timeInZone } from '../lib/time'
import { type Account, type Platform, PLATFORM } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Confirm, Empty, ErrorNote, Loaded, Note, say } from '../ui'
import { ConnectButton } from './Connect'

type Slot = { id: string; weekday: number; local_time: string; active: boolean }
type Row = Account & { token_expires_at: string | null; schedule_slots: Slot[] }
type Other = Pick<Row, 'id' | 'name' | 'platform' | 'is_test' | 'schedule_slots'> & { brands: { id: string; name: string } }
// 3 January 2027 is a Sunday, day 0.
const DAYS = Array.from({ length: 7 }, (_, i) => formatDay(`2027-01-0${3 + i}`, { weekday: 'long' }))

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const inUse = (a: { schedule_slots: Slot[] }) => a.schedule_slots.filter(s => s.active)

/** Gives an account the same posting times. New times go in before old ones go, so a lost connection never leaves it empty. */
async function copyTimes(times: Slot[], to: Other) {
  const table = () => supabase.from('schedule_slots')
  const same = (a: Slot) => (b: Slot) => a.weekday === b.weekday && a.local_time === b.local_time
  const missing = times.filter(t => !to.schedule_slots.some(same(t)))
  const off = to.schedule_slots.filter(s => !s.active && times.some(same(s))).map(s => s.id)
  const extra = to.schedule_slots.filter(s => !times.some(same(s))).map(s => s.id)
  if (missing.length) await run(table().insert(missing.map(({ weekday, local_time }) => ({ account_id: to.id, weekday, local_time }))).select('id'))
  if (off.length) await run(table().update({ active: true }).in('id', off).select('id'))
  if (extra.length) await run(table().delete().in('id', extra).select('id'))
}

export function Accounts({ brandId }: { brandId: string }) {
  const load = useLoad(() => run(supabase.from('accounts')
    .select('id, name, platform, status, is_test, token_expires_at, schedule_slots(id, weekday, local_time, active)')
    .eq('brand_id', brandId).neq('status', 'disconnected').order('platform').returns<Row[]>()))
  const { busy, error, act } = useAction()
  const add = (p_platform: Platform) => act(async () => {
    await run(supabase.rpc('add_test_account', { p_brand: brandId, p_platform }))
    await load.reload()
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="mr-auto text-base font-semibold">Accounts and weekly schedule</h4>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline" size="sm" disabled={busy}><Plus aria-hidden />Add a test account</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(Object.keys(PLATFORM) as Platform[]).map(p => <DropdownMenuItem key={p} onSelect={() => void add(p)}>Test {PLATFORM[p]}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error && <ErrorNote text={error} />}
      <Loaded load={load}>
        {rows => rows.length
          ? <div className="space-y-6">{rows.map(a => <AccountRow key={a.id} account={a} reload={load.reload} />)}</div>
          : <Empty title="No accounts yet">Connect one above. A test account publishes nowhere, so you can try everything safely.</Empty>}
      </Loaded>
    </div>
  )
}

function AccountRow({ account: a, reload }: { account: Row; reload: () => Promise<void> }) {
  const { busy, error, act } = useAction()
  const slots = supabase.from('schedule_slots')
  const left = a.token_expires_at ? Date.parse(a.token_expires_at) - Date.now() : Infinity
  const over = a.status === 'needs_reconnect' || left <= 0
  const ends = left < 14 * 86_400_000
  const change = (query: PromiseLike<{ data: unknown; error: { message: string } | null }>) =>
    act(async () => { await run(query); await reload() })

  function addSlot(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const local_time = String(f.get('time'))
    const days = (f.get('weekday') === 'all' ? DAYS.map((_, i) => i) : [Number(f.get('weekday'))])
      .filter(d => !a.schedule_slots.some(s => s.weekday === d && s.local_time.startsWith(local_time)))
    if (days.length) void change(slots.insert(days.map(weekday => ({ account_id: a.id, weekday, local_time }))).select('id'))
  }
  const disconnect = () => void change(supabase.rpc('disconnect_account', { p_account: a.id }))

  return (
    <section className="space-y-3" aria-label={a.name}>
      <div className="flex items-center gap-2.5">
        <PlatformMark platform={a.platform} className="size-5" />
        <h5 className="min-w-0 truncate font-medium">{a.name}</h5>
        {a.is_test && <span className="shrink-0 text-sm text-muted-foreground max-sm:hidden">Test, publishes nowhere</span>}
        <Confirm title={`Disconnect ${a.name}?`} action="Disconnect" stop onConfirm={disconnect}
          trigger={<Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" disabled={busy}>Disconnect</Button>}>
          Its scheduled posts will not be published. You can connect it again later.
        </Confirm>
      </div>
      {(over || ends) && (
        <Note tone={over ? 'stop' : 'wait'} className="flex flex-wrap items-center gap-3">
          <p className="min-w-56 flex-1">{over ? 'The connection has ended. Nothing is sent until you connect again.'
            : `The connection ends on ${formatDay(a.token_expires_at!.slice(0, 10), { day: 'numeric', month: 'long' })}. Connect again before then.`}</p>
          <ConnectButton provider={a.platform === 'linkedin' || a.platform === 'youtube' ? a.platform : 'meta'} label="Connect again" />
        </Note>
      )}
      <ul aria-label="Weekly posting times" className="grid gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-7">
        {DAYS.map((day, weekday) => {
          const times = a.schedule_slots.filter(s => s.weekday === weekday).sort((x, y) => x.local_time.localeCompare(y.local_time))
          return (
            <li key={day} className="flex gap-2 bg-card p-2 md:min-h-24 md:flex-col max-md:items-center max-md:px-3">
              <span className="text-sm text-muted-foreground max-md:w-10 md:text-center">{day.slice(0, 3)}</span>
              <div className="flex flex-1 flex-wrap content-start gap-1.5 md:flex-col">
                {times.map(s => <Time key={s.id} slot={s} day={day} busy={busy} change={change} />)}
              </div>
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <form className="flex items-center gap-2 max-md:grid max-md:w-full max-md:grid-cols-2" onSubmit={addSlot}>
          <NativeSelect wrapperClassName="md:w-40" name="weekday" aria-label="Day"><option value="all">Every day</option>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</NativeSelect>
          <Input className="md:w-36" name="time" type="time" aria-label="Time" defaultValue="20:00" required />
          <Button variant="outline" className="max-md:col-span-2" disabled={busy}><Plus aria-hidden />Add time</Button>
        </form>
        <CopyTimes from={a} busy={busy} copy={to => void act(async () => {
          for (const other of to) await copyTimes(inUse(a), other)
          say('Schedule copied', `To ${to.map(o => o.name).join(', ')}.`)
        }).then(reload)} />
      </div>
      {error && <ErrorNote text={error} />}
    </section>
  )
}

/** One posting time. Pressing it opens what can be done with it. */
function Time({ slot: s, day, busy, change }: {
  slot: Slot; day: string; busy: boolean; change: (query: PromiseLike<{ data: unknown; error: { message: string } | null }>) => Promise<void>
}) {
  const slots = supabase.from('schedule_slots')
  const time = timeInZone(`2027-01-03T${s.local_time}Z`, 'UTC')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button disabled={busy} aria-label={`${day} ${time}${s.active ? '' : ', off'}`}
          className={cn('h-8 cursor-pointer rounded-md px-2 text-sm font-medium whitespace-nowrap tabular-nums transition-colors max-md:h-11 md:w-full',
            s.active ? 'bg-stamp-soft text-primary hover:bg-stamp-soft/70' : 'bg-muted text-muted-foreground line-through hover:bg-accent')}>{time}</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => void change(slots.update({ active: !s.active }).eq('id', s.id).select('id'))}>{s.active ? 'Turn off' : 'Turn on'}</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => void change(slots.delete().eq('id', s.id).select('id'))}>Remove</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Asks which accounts, of any brand, get the posting times of this one. */
function CopyTimes({ from, busy, copy }: { from: Row; busy: boolean; copy: (to: Other[]) => void }) {
  const [picked, pick] = useState<Other[]>([])
  const times = inUse(from).length
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" className="max-md:w-full" disabled={busy || !times}><Copy aria-hidden />Copy to other accounts</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Copy the schedule of {from.name}</AlertDialogTitle>
          <AlertDialogDescription className="text-pretty">
            The accounts you choose get its {plural(times, 'posting time')} a week. Their own times are replaced. Posts already planned stay as they are.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Others from={from.id} picked={picked} pick={pick} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={!picked.length} onClick={() => copy(picked)}>
            {picked.length ? `Copy to ${plural(picked.length, 'account')}` : 'Copy'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Mounted each time the question opens, so it starts empty and knows the times as they are now. */
function Others({ from, picked, pick }: { from: string; picked: Other[]; pick: (to: Other[]) => void }) {
  const load = useLoad(() => run(supabase.from('accounts')
    .select('id, name, platform, is_test, brands!inner(id, name), schedule_slots(id, weekday, local_time, active)')
    .neq('id', from).neq('status', 'disconnected').order('platform').order('name').overrideTypes<Other[], { merge: false }>()))
  useEffect(() => pick([]), [pick])
  const has = (o: Other) => picked.some(p => p.id === o.id)

  return (
    <Loaded load={load} lines={1}>
      {others => {
        if (!others.length) return <Empty title="No other accounts yet">Connect another one first.</Empty>
        const brands = [...new Map(others.map(o => [o.brands.id, o.brands.name]))].sort((a, b) => a[1].localeCompare(b[1]))
        const all = picked.length === others.length
        return (
          <div className="-mx-2 max-h-[50dvh] space-y-3 overflow-y-auto px-2">
            {others.length > 1 && (
              <Choice checked={all} onChange={() => pick(all ? [] : others)}>All accounts</Choice>
            )}
            {brands.map(([id, name]) => (
              <div key={id} role="group" aria-label={name}>
                <p className="text-sm text-muted-foreground">{name}</p>
                {others.filter(o => o.brands.id === id).map(o => (
                  <Choice key={o.id} checked={has(o)} onChange={() => pick(has(o) ? picked.filter(p => p.id !== o.id) : [...picked, o])}>
                    <PlatformMark platform={o.platform} className="size-5" />
                    <span className="min-w-0 flex-1 truncate">{o.name}{o.is_test && ' (test)'}</span>
                    <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{plural(inUse(o).length, 'time')} now</span>
                  </Choice>
                ))}
              </div>
            ))}
          </div>
        )
      }}
    </Loaded>
  )
}

const Choice = ({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: ReactNode }) => (
  <label className="flex min-h-11 cursor-pointer items-center gap-3"><Checkbox checked={checked} onCheckedChange={onChange} />{children}</label>
)

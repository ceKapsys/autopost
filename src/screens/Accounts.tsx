import { type FormEvent } from 'react'
import { run, supabase } from '../lib/supabase'
import { formatDay, timeInZone } from '../lib/time'
import type { Account, Platform } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Empty, ErrorNote, Loaded } from '../ui'

type Slot = { id: string; weekday: number; local_time: string; active: boolean }
type Row = Account & { schedule_slots: Slot[] }
// 3 January 2027 is a Sunday, day 0.
const DAYS = Array.from({ length: 7 }, (_, i) => formatDay(`2027-01-0${3 + i}`, { weekday: 'long' }))

export function Accounts({ brandId }: { brandId: string }) {
  const load = useLoad(() => run(supabase.from('accounts')
    .select('id, name, platform, status, is_test, schedule_slots(id, weekday, local_time, active)')
    .eq('brand_id', brandId).neq('status', 'disconnected').order('platform').returns<Row[]>()))
  const { busy, error, act } = useAction()
  const add = (p_platform: Platform) => act(async () => {
    await run(supabase.rpc('add_test_account', { p_brand: brandId, p_platform }))
    await load.reload()
  })

  return (
    <div className="space-y-3 border-t border-line pt-3">
      <h4 className="font-semibold">Accounts and weekly schedule</h4>
      {error && <ErrorNote text={error} />}
      <Loaded load={load}>
        {rows => (
          <>
            {rows.length === 0 && <Empty title="No accounts yet">Real accounts can be connected in Phase 3. A test account publishes nowhere, so you can try everything safely.</Empty>}
            {rows.map(a => <AccountRow key={a.id} account={a} reload={load.reload} />)}
          </>
        )}
      </Loaded>
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={busy} onClick={() => void add('facebook')}>Add test Facebook</button>
        <button className="btn" disabled={busy} onClick={() => void add('instagram')}>Add test Instagram</button>
      </div>
    </div>
  )
}

function AccountRow({ account: a, reload }: { account: Row; reload: () => Promise<void> }) {
  const { busy, error, act } = useAction()
  const slots = supabase.from('schedule_slots')
  const change = (query: PromiseLike<{ data: unknown; error: { message: string } | null }>) =>
    act(async () => { await run(query); await reload() })

  function addSlot(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const weekday = Number(f.get('weekday'))
    const local_time = String(f.get('time'))
    if (a.schedule_slots.some(s => s.weekday === weekday && s.local_time.startsWith(local_time))) return
    void change(slots.insert({ account_id: a.id, weekday, local_time }).select('id'))
  }
  function disconnect() {
    if (!confirm(`Disconnect ${a.name}? Its scheduled posts will not be published.`)) return
    void change(supabase.rpc('disconnect_account', { p_account: a.id }))
  }

  return (
    <section className="space-y-2 rounded-lg bg-page p-3" aria-label={a.name}>
      <div className="flex items-center justify-between gap-2">
        <h5 className="min-w-0 font-medium break-words">{a.name}{a.status === 'needs_reconnect' && ' · needs reconnecting'}</h5>
        <button className="btn" disabled={busy} onClick={disconnect}>Disconnect</button>
      </div>
      <ul>
        {[...a.schedule_slots].sort((x, y) => x.weekday - y.weekday || x.local_time.localeCompare(y.local_time)).map(s => {
          const label = `${DAYS[s.weekday]} ${timeInZone(`2027-01-03T${s.local_time}Z`, 'UTC')}`
          return (
            <li key={s.id} className="flex items-center justify-between gap-2">
              <label className="flex min-h-11 flex-1 items-center gap-3">
                <input type="checkbox" className="size-5 accent-brand" checked={s.active} disabled={busy}
                  onChange={e => void change(slots.update({ active: e.target.checked }).eq('id', s.id).select('id'))} />
                {label}
              </label>
              <button className="min-h-11 px-3 text-stop" disabled={busy} aria-label={`Remove ${label}`}
                onClick={() => void change(slots.delete().eq('id', s.id).select('id'))}>Remove</button>
            </li>
          )
        })}
      </ul>
      <form className="flex flex-wrap gap-2" onSubmit={addSlot}>
        <select className="field min-w-32 flex-1" name="weekday" aria-label="Day">{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
        <input className="field min-w-32 flex-1" name="time" type="time" aria-label="Time" defaultValue="20:00" required />
        <button className="btn" disabled={busy}>Add time</button>
      </form>
      {error && <ErrorNote text={error} />}
    </section>
  )
}

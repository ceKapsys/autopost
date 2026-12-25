import { cn } from 'cn'
import { DEFAULT_TIMEZONE, LIMITS, MB, NEARLY_FULL } from '../config'
import { run, supabase } from '../lib/supabase'
import { formatInZone } from '../lib/time'
import { useLoad } from '../lib/useLoad'
import { Loaded, Page, SectionTitle } from '../ui'

export type UsageReport = {
  database: number; storage: number; calls: number
  instagram: { id: string; name: string; published: number }[]
  last_backup_at: string | null; backup_due: boolean
}
export const loadUsage = () => run(supabase.rpc('usage_report')) as Promise<UsageReport>

type Row = { name: string; used: number; limit: number; show: (n: number) => string }
const mb = (n: number) => `${Math.ceil(n / MB).toLocaleString('en')} MB`
const whole = (n: number) => n.toLocaleString('en')

const rows = (u: UsageReport): Row[] => [
  { name: 'Photos and videos', used: u.storage, limit: LIMITS.storage, show: mb },
  { name: 'Database', used: u.database, limit: LIMITS.database, show: mb },
  { name: 'Function calls this month', used: u.calls, limit: LIMITS.calls, show: whole },
  ...u.instagram.map(a => ({ name: `${a.name}: posts in 24 hours`, used: a.published, limit: LIMITS.instagramPerDay, show: whole })),
]
const nearlyFull = (r: Row) => r.used / r.limit >= NEARLY_FULL

/** What Today should mention. Usually nothing. */
export const warnings = (u: UsageReport) => [
  ...rows(u).filter(nearlyFull).map(r => `${r.name}: ${Math.floor(r.used / r.limit * 100)}% of the free limit used`),
  ...(u.backup_due ? [u.last_backup_at ? 'The last backup is more than a week old' : 'No backup has been made yet'] : []),
]

export function Usage() {
  const load = useLoad(loadUsage)
  return (
    <Page title="Usage and backups" width="max-w-[1180px]">
      <Loaded load={load}>
        {u => (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <section className="space-y-3">
              <SectionTitle>Free limits</SectionTitle>
              <ul className="sheet divide-y">
                {rows(u).map(r => {
                  const full = nearlyFull(r)
                  return (
                    <li key={r.name} className="space-y-2 p-5 max-md:p-4">
                      <p className="flex flex-wrap items-baseline justify-between gap-x-4">
                        <span className="font-medium">{r.name}</span>
                        <span className="text-muted-foreground tabular-nums">{r.show(r.used)} of {r.show(r.limit)}</span>
                      </p>
                      <div role="meter" aria-label={r.name} aria-valuemin={0} aria-valuemax={r.limit} aria-valuenow={r.used}
                        aria-valuetext={`${r.show(r.used)} of ${r.show(r.limit)}`}
                        className={cn('h-2 overflow-hidden rounded-full', full ? 'bg-stop-soft' : 'bg-stamp-soft')}>
                        <div className={cn('h-full rounded-full', full ? 'bg-stop' : 'bg-primary')}
                          style={{ width: `${Math.min(100, r.used / r.limit * 100)}%`, minWidth: r.used ? 4 : 0 }} />
                      </div>
                      {full && <p className="text-stop">Nearly full. See "Running out of space" in docs/RUNBOOK.md.</p>}
                    </li>
                  )
                })}
              </ul>
              <p className="text-sm text-pretty text-muted-foreground">
                Data transfer (5 GB a month) is only shown by Supabase, on its{' '}
                <a className="text-primary underline underline-offset-4" href="https://supabase.com/dashboard/org/_/usage" target="_blank" rel="noreferrer">usage page</a>.
              </p>
            </section>
            <section className="space-y-3">
              <SectionTitle>Backup</SectionTitle>
              <div className="sheet space-y-2 p-5 max-md:p-4">
                <p className={cn('font-medium', u.backup_due && 'text-stop')}>
                  {u.last_backup_at ? `Last backup: ${formatInZone(u.last_backup_at, DEFAULT_TIMEZONE)}` : 'No backup yet'}
                </p>
                <p className="text-pretty text-muted-foreground">Once a week, run <code className="rounded bg-muted px-1.5 py-0.5 text-sm text-ink">npm run backup</code> on your computer. Supabase makes no backups on the free plan.</p>
              </div>
            </section>
          </div>
        )}
      </Loaded>
    </Page>
  )
}

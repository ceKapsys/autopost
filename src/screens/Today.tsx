import type { ReactNode } from 'react'
import { DEFAULT_TIMEZONE } from '../config'
import { run, supabase } from '../lib/supabase'
import { formatInZone } from '../lib/time'
import { useLoad } from '../lib/useLoad'
import { Empty, Loaded, Page } from '../ui'

type Target = {
  id: string
  final_text: string
  scheduled_at: string | null
  status: string
  last_error: string | null
  accounts: { name: string; platform: string; brands: { timezone: string } }
}
const COLUMNS = 'id, final_text, scheduled_at, status, last_error, accounts(name, platform, brands(timezone))'

async function loadToday() {
  const targets = () => supabase.from('post_targets').select(COLUMNS)
  const [waiting, failed, next, replies, accounts] = await Promise.all([
    run(targets().eq('status', 'pending_approval').order('scheduled_at').limit(20).overrideTypes<Target[], { merge: false }>()),
    run(targets().in('status', ['failed', 'needs_check']).order('updated_at', { ascending: false }).limit(20).overrideTypes<Target[], { merge: false }>()),
    run(targets().eq('status', 'approved').order('scheduled_at').limit(5).overrideTypes<Target[], { merge: false }>()),
    supabase.from('reply_drafts').select('id', { count: 'exact', head: true }).eq('status', 'pending_approval'),
    supabase.from('accounts').select('id', { count: 'exact', head: true }).neq('status', 'active'),
  ])
  if (replies.error) throw new Error(replies.error.message || 'Could not load replies')
  if (accounts.error) throw new Error(accounts.error.message || 'Could not load accounts')
  return { waiting, failed, next, replies: replies.count ?? 0, reconnect: accounts.count ?? 0 }
}

export function Today() {
  const load = useLoad(loadToday)
  return (
    <Page title="Today">
      <Loaded load={load}>
        {d => (
          <>
            {d.reconnect > 0 && (
              <p className="rounded-xl bg-wait-soft p-4 text-wait">{plural(d.reconnect, 'account needs', 'accounts need')} reconnecting.</p>
            )}
            <Section title="Failures" items={d.failed} empty="No failures" />
            <Section title="Waiting for approval" items={d.waiting} empty="No posts waiting">
              {d.replies > 0 && <p className="card">{plural(d.replies, 'reply is', 'replies are')} waiting for approval.</p>}
            </Section>
            <Section title="Next posts" items={d.next} empty="Nothing scheduled" />
          </>
        )}
      </Loaded>
    </Page>
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Section({ title, items, empty, children }: {
  title: string; items: Target[]; empty: string; children?: ReactNode
}) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {items.length === 0 && !children && <Empty title={empty} />}
      {items.map(t => (
        <article key={t.id} className="card">
          <p className="text-sm text-muted">
            {t.accounts.name} · {t.scheduled_at
              ? formatInZone(t.scheduled_at, t.accounts.brands.timezone || DEFAULT_TIMEZONE) : 'No time set'}
          </p>
          <p className="mt-1 line-clamp-3 break-words whitespace-pre-line">{t.final_text || 'No text'}</p>
          {t.status === 'needs_check' && <p className="mt-2 text-wait">Check the platform: this may already be published.</p>}
          {t.last_error && <p className="mt-2 text-stop">{t.last_error}</p>}
        </article>
      ))}
      {children}
    </section>
  )
}

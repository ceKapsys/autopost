import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { run, supabase } from '../lib/supabase'
import { type Target, TARGET_COLUMNS } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { PostCard } from '../PostCard'
import { loadUsage, warnings } from './Usage'
import { Empty, ErrorNote, Loaded, Page } from '../ui'

async function loadToday() {
  const targets = () => supabase.from('post_targets').select(TARGET_COLUMNS)
  const [failed, next, notes, waiting, replies, accounts, stuck, flagged] = await Promise.all([
    run(targets().in('status', ['failed', 'needs_check']).order('updated_at', { ascending: false }).limit(20).overrideTypes<Target[], { merge: false }>()),
    run(targets().in('status', ['approved', 'publishing']).order('scheduled_at').limit(5).overrideTypes<Target[], { merge: false }>()),
    loadUsage().then(warnings, () => []), // the usage page shows its own error; Today must still open
    supabase.from('post_targets').select('id', { count: 'exact', head: true }).eq('status', 'pending_approval'),
    supabase.from('reply_drafts').select('id', { count: 'exact', head: true }).eq('status', 'pending_approval'),
    supabase.from('accounts').select('id', { count: 'exact', head: true }).eq('status', 'needs_reconnect'),
    supabase.from('reply_drafts').select('id', { count: 'exact', head: true }).in('status', ['failed', 'needs_check']),
    supabase.from('comments').select('id', { count: 'exact', head: true }).eq('status', 'flagged'),
  ])
  for (const r of [waiting, replies, accounts, stuck, flagged]) if (r.error) throw new Error(r.error.message || 'Could not load Today')
  return { failed, next, notes, waiting: waiting.count ?? 0, replies: replies.count ?? 0, reconnect: accounts.count ?? 0,
    stuck: stuck.count ?? 0, flagged: flagged.count ?? 0 }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function Today() {
  const load = useLoad(loadToday)
  const { busy, error, act } = useAction()
  const settle = (t: Target, was_published: boolean) => act(async () => {
    await run(supabase.rpc('resolve_check', { target_id: t.id, was_published }))
    await load.reload()
  })
  const dismiss = (t: Target) => act(async () => {
    await run(supabase.rpc('set_target_status', { target_id: t.id, new_status: 'cancelled' }))
    await load.reload()
  })

  return (
    <Page title="Today">
      {error && <ErrorNote text={error} />}
      <Loaded load={load}>
        {d => (
          <>
            {d.reconnect > 0 && (
              <p className="rounded-xl bg-wait-soft p-4 text-wait">{plural(d.reconnect, 'account needs', 'accounts need')} reconnecting.</p>
            )}
            {d.notes.map(n => <Go key={n} to="/usage" text={n} />)}
            <Section title="Waiting for approval" empty="Nothing waiting">
              {d.waiting > 0 && <Go to="/approvals" text={`${plural(d.waiting, 'post', 'posts')} to review`} />}
              {d.replies > 0 && <Go to="/approvals#replies" text={`${plural(d.replies, 'reply', 'replies')} to review`} />}
              {d.flagged > 0 && <Go to="/comments?show=flagged" text={plural(d.flagged, 'flagged comment', 'flagged comments')} />}
            </Section>
            <Section title="Failures" empty="No failures">
              {d.stuck > 0 && <Go to="/comments?show=problems" text={`${plural(d.stuck, 'reply', 'replies')} not sent or not confirmed`} />}
              {d.failed.map(t => (
                <PostCard key={t.id} target={t}>
                  {t.status === 'needs_check' ? (
                    <>
                      <p>Look at {t.accounts.name}. Is this post there?</p>
                      <div className="flex flex-wrap gap-2">
                        <button className="btn" disabled={busy} onClick={() => void settle(t, true)}>Yes, it was published</button>
                        <button className="btn" disabled={busy} onClick={() => void settle(t, false)}>No, it is not there</button>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Link className="btn btn-primary" to={`/compose/${t.post_id}`}>Fix and reschedule</Link>
                      <button className="btn" disabled={busy} onClick={() => void dismiss(t)}>Don't publish</button>
                    </div>
                  )}
                </PostCard>
              ))}
            </Section>
            <Section title="Next posts" empty="Nothing scheduled">
              {d.next.map(t => <PostCard key={t.id} target={t} />)}
            </Section>
          </>
        )}
      </Loaded>
    </Page>
  )
}

const Go = ({ to, text }: { to: string; text: string }) => (
  <Link to={to} className="card flex min-h-11 items-center justify-between gap-3 font-medium">
    {text} <span className="text-brand">Review</span>
  </Link>
)

function Section({ title, empty, children }: { title: string; empty: string; children: ReactNode }) {
  const some = [children].flat(2).some(Boolean)
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {some ? children : <Empty title={empty} />}
    </section>
  )
}

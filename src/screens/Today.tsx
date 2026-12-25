import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { CalendarDaysIcon, CheckCheckIcon, MessageCircleIcon } from '@/components/motion/icons'
import { RecapCard, type RecapPart } from '@/components/motion/recap-card'
import { Button } from '@/components/ui/button'
import { DEFAULT_TIMEZONE } from '../config'
import { run, supabase } from '../lib/supabase'
import { formatDay, toLocal } from '../lib/time'
import { type Target, TARGET_COLUMNS } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { PostCard, PostRow } from '../PostCard'
import { PostNow } from '../PostNow'
import { loadUsage, warnings } from './Usage'
import { Empty, ErrorNote, Go, Loaded, Page, SectionTitle } from '../ui'

async function loadToday() {
  const targets = () => supabase.from('post_targets').select(TARGET_COLUMNS)
  const count = (table: string) => supabase.from(table).select('id', { count: 'exact', head: true })
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
  const [failed, next, notes, waiting, replies, accounts, stuck, flagged, open, week] = await Promise.all([
    run(targets().in('status', ['failed', 'needs_check']).order('updated_at', { ascending: false }).limit(20).overrideTypes<Target[], { merge: false }>()),
    run(targets().in('status', ['approved', 'publishing']).order('scheduled_at').limit(30).overrideTypes<Target[], { merge: false }>()),
    loadUsage().then(warnings, () => []), // the usage page shows its own error; Today must still open
    count('post_targets').eq('status', 'pending_approval'),
    count('reply_drafts').eq('status', 'pending_approval'),
    count('accounts').or(`status.eq.needs_reconnect,token_expires_at.lt.${inDays(7)}`),
    count('reply_drafts').in('status', ['failed', 'needs_check']),
    count('comments').eq('status', 'flagged'),
    count('comments').in('status', ['new', 'drafted']),
    count('post_targets').in('status', ['approved', 'publishing']).lt('scheduled_at', inDays(7)),
  ])
  for (const r of [waiting, replies, accounts, stuck, flagged, open, week]) if (r.error) throw new Error(r.error.message || 'Could not load Today')
  const byHand = (t: Target) => t.by_hand && t.status === 'approved' && Date.parse(t.scheduled_at!) <= Date.now()
  return {
    failed, press: next.filter(byHand), next: next.filter(t => !byHand(t)).slice(0, 6), notes, waiting: waiting.count ?? 0, replies: replies.count ?? 0,
    reconnect: accounts.count ?? 0, stuck: stuck.count ?? 0, flagged: flagged.count ?? 0, open: open.count ?? 0, week: week.count ?? 0,
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The state of things as one sentence. Each number leads to where the work is. */
function sentence(d: Awaited<ReturnType<typeof loadToday>>): RecapPart[] {
  const waits = [
    d.waiting && [{ value: d.waiting, suffix: d.waiting === 1 ? ' post' : ' posts', icon: CheckCheckIcon, to: '/approvals' }, ' to approve'],
    d.replies && [{ value: d.replies, suffix: d.replies === 1 ? ' reply' : ' replies', to: '/approvals#replies' }, ' to check'],
    d.open && [{ value: d.open, suffix: d.open === 1 ? ' comment' : ' comments', icon: MessageCircleIcon, to: '/comments' }, ' without an answer'],
  ].filter(Boolean) as RecapPart[][]
  return [
    ...(d.week ? [{ value: d.week, suffix: d.week === 1 ? ' post' : ' posts', icon: CalendarDaysIcon, to: '/calendar' }, ` ${d.week === 1 ? 'goes' : 'go'} out in the next 7 days. `]
      : ['Nothing goes out in the next 7 days. ']),
    ...(waits.length ? ['You have ', ...waits.flatMap((w, i) => [i === 0 ? '' : i === waits.length - 1 ? ' and ' : ', ', ...w]), '.'] : ['Nothing to approve or answer.']),
  ]
}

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
    <Page title="Today" tools={<Button asChild><Link to="/compose"><Plus aria-hidden />New post</Link></Button>}>
      {error && <ErrorNote text={error} />}
      <Loaded load={load}>
        {d => (
          <div className="grid grid-cols-1 items-start gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_400px]">
            <div className="space-y-7">
              <RecapCard className="sheet overflow-hidden" parts={sentence(d)}
                title={formatDay(toLocal(new Date(), DEFAULT_TIMEZONE).slice(0, 10), { weekday: 'long', day: 'numeric', month: 'long' })}>
                {d.reconnect + d.notes.length + d.flagged + d.stuck > 0 && (
                  <div className="divide-y border-t">
                    {d.reconnect > 0 && <Go to="/settings">{plural(d.reconnect, 'account needs', 'accounts need')} connecting again</Go>}
                    {d.stuck > 0 && <Go to="/comments?show=problems">{plural(d.stuck, 'reply', 'replies')} not sent or not confirmed</Go>}
                    {d.flagged > 0 && <Go to="/comments?show=flagged">{plural(d.flagged, 'flagged comment', 'flagged comments')}</Go>}
                    {d.notes.map(n => <Go key={n} to="/usage">{n}</Go>)}
                  </div>
                )}
              </RecapCard>
              {d.press.length > 0 && (
                <Section title="Time to post on LinkedIn">
                  {d.press.map(t => <PostCard key={t.id} target={t}><PostNow target={t} reload={load.reload} /></PostCard>)}
                </Section>
              )}
              {d.failed.length > 0 && (
                <Section title="Failures">
                  {d.failed.map(t => (
                    <PostCard key={t.id} target={t}>
                      {t.status === 'needs_check' ? (
                        <>
                          <p>Look at {t.accounts.name}. Is this post there?</p>
                          <div className="flex flex-wrap gap-2">
                            <Button variant="outline" disabled={busy} onClick={() => void settle(t, true)}>Yes, it was published</Button>
                            <Button variant="outline" disabled={busy} onClick={() => void settle(t, false)}>No, it is not there</Button>
                          </div>
                        </>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Button asChild><Link to={`/compose/${t.post_id}`}>Fix and reschedule</Link></Button>
                          <Button variant="ghost" disabled={busy} onClick={() => void dismiss(t)}>Don't publish</Button>
                        </div>
                      )}
                    </PostCard>
                  ))}
                </Section>
              )}
            </div>
            <Section title="Next posts">
              {d.next.length ? (
                <div className="sheet divide-y">{d.next.map(t => <PostRow key={t.id} target={t}><PostNow target={t} reload={load.reload} /></PostRow>)}</div>
              ) : <Empty title="Nothing scheduled">Approved posts line up here.</Empty>}
              {d.next.length > 0 && <Button asChild variant="link" className="px-1"><Link to="/calendar">Open the calendar</Link></Button>}
            </Section>
          </div>
        )}
      </Loaded>
    </Page>
  )
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-3"><SectionTitle>{title}</SectionTitle>{children}</section>
)

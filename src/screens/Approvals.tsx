import { useState } from 'react'
import { Link } from 'react-router'
import { run, supabase } from '../lib/supabase'
import { type Target, TARGET_COLUMNS } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { CommentCard, cardKey, loadComments } from '../CommentCard'
import { PostCard } from '../PostCard'
import { Empty, ErrorNote, Loaded, Page } from '../ui'

type Waiting = Target & { problem: string | null }

export function Approvals() {
  return (
    <Page title="Approvals">
      <h2 className="text-lg font-semibold">Posts</h2>
      <Posts />
      <h2 id="replies" className="pt-4 text-lg font-semibold">Replies</h2>
      <Replies />
    </Page>
  )
}

function Replies() {
  const load = useLoad(() => loadComments(q => q.eq('reply_drafts.status', 'pending_approval'), true))
  return (
    <Loaded load={load}>
      {items => items.length
        ? items.map(c => <CommentCard key={cardKey(c)} comment={c} reload={load.reload} />)
        : <Empty title="No replies are waiting" />}
    </Loaded>
  )
}

function Posts() {
  const load = useLoad(() => run(supabase.from('post_targets').select(`${TARGET_COLUMNS}, problem`)
    .eq('status', 'pending_approval').order('scheduled_at').limit(100).overrideTypes<Waiting[], { merge: false }>()))
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const { busy, error, act } = useAction()

  const approve = (items: Waiting[]) => act(async () => {
    try {
      // The revision is what is on screen: a version changed since then is refused.
      await run(supabase.rpc('approve_targets', { items: items.map(t => ({ id: t.id, revision: t.revision })) }))
    } finally {
      setPicked(new Set())
      await load.reload()
    }
  })
  const reject = (t: Waiting) => act(async () => {
    await run(supabase.rpc('set_target_status', { target_id: t.id, new_status: 'cancelled' }))
    await load.reload()
  })

  return (
    <>
      {error && <ErrorNote text={error} />}
      <Loaded load={load}>
        {items => {
          // A restored post may already be out, so it carries a note and must be approved on its own.
          const ready = items.filter(t => !t.problem && !t.last_error)
          const chosen = ready.filter(t => picked.has(t.id))
          if (!items.length) return <Empty title="No posts are waiting" />
          return (
            <>
              {ready.length > 1 && (
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex min-h-11 items-center gap-3">
                    <input type="checkbox" className="size-6 accent-brand" checked={chosen.length === ready.length}
                      onChange={e => setPicked(new Set(e.target.checked ? ready.map(t => t.id) : []))} />
                    Select all that are ready
                  </label>
                  {chosen.length > 0 && (
                    <button className="btn btn-primary" disabled={busy} onClick={() => void approve(chosen)}>
                      Approve {chosen.length} selected
                    </button>
                  )}
                </div>
              )}
              {items.map(t => (
                <PostCard key={t.id} target={t} select={ready.length > 1 && ready.includes(t) && (
                  <input type="checkbox" className="mt-0.5 size-6 accent-brand" checked={picked.has(t.id)}
                    aria-label={`Select ${t.accounts.name}`}
                    onChange={e => {
                      const next = new Set(picked)
                      if (e.target.checked) next.add(t.id)
                      else next.delete(t.id)
                      setPicked(next)
                    }} />
                )}>
                  {t.problem && <p className="rounded-lg bg-wait-soft p-3 text-wait">{t.problem}</p>}
                  <div className="flex flex-wrap gap-2">
                    <button className="btn btn-primary" disabled={busy || !!t.problem} onClick={() => void approve([t])}>Approve</button>
                    <Link className="btn" to={`/compose/${t.post_id}`}>Edit</Link>
                    <button className="btn btn-stop" disabled={busy} onClick={() => void reject(t)}>Reject</button>
                  </div>
                </PostCard>
              ))}
            </>
          )
        }}
      </Loaded>
    </>
  )
}

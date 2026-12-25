import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useReducedMotion } from 'motion/react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { run, supabase } from '../lib/supabase'
import { type Target, TARGET_COLUMNS } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { CommentCard, cardKey, loadComments } from '../CommentCard'
import { PostCard } from '../PostCard'
import { Empty, ErrorNote, Loaded, Note, Page, say, SectionTitle } from '../ui'

type Waiting = Target & { problem: string | null }

/** Two trays side by side: posts, and replies to comments. */
export function Approvals() {
  const { hash } = useLocation()
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView() }, [hash])
  return (
    <Page title="Approvals">
      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-8 xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <section className="space-y-3"><Posts /></section>
        <section className="space-y-3"><Replies /></section>
      </div>
    </Page>
  )
}

function Replies() {
  const load = useLoad(() => loadComments(q => q.eq('reply_drafts.status', 'pending_approval'), true))
  return (
    <>
      <div className="flex min-h-11 items-center"><SectionTitle id="replies" count={load.data?.length}>Replies</SectionTitle></div>
      <Loaded load={load}>
        {items => items.length
          ? items.map(c => <CommentCard key={cardKey(c)} comment={c} reload={load.reload} />)
          : <Empty title="No replies are waiting">Replies that Claude or a rule drafts wait here for you.</Empty>}
      </Loaded>
    </>
  )
}

function Posts() {
  const load = useLoad(() => run(supabase.from('post_targets').select(`${TARGET_COLUMNS}, problem`)
    .eq('status', 'pending_approval').order('scheduled_at').limit(100).overrideTypes<Waiting[], { merge: false }>()))
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [stamped, setStamped] = useState<Set<string>>(new Set())
  const { busy, error, act } = useAction()
  const still = useReducedMotion()

  const approve = (items: Waiting[]) => act(async () => {
    try {
      // The revision is what is on screen: a version changed since then is refused.
      await run(supabase.rpc('approve_targets', { items: items.map(t => ({ id: t.id, revision: t.revision })) }))
      setStamped(new Set(items.map(t => t.id)))
      say(items.length === 1 ? 'Post approved' : `${items.length} posts approved`)
      await new Promise(r => setTimeout(r, still ? 0 : 600)) // long enough to see the stamp
    } finally {
      setPicked(new Set())
      await load.reload()
      setStamped(new Set())
    }
  })
  const reject = (t: Waiting) => act(async () => {
    await run(supabase.rpc('set_target_status', { target_id: t.id, new_status: 'cancelled' }))
    say('Post rejected', 'It will not be published.', 'info')
    await load.reload()
  })
  const pick = (id: string, on: boolean) => setPicked(old => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next })

  // A restored post may already be out, so it carries a note and must be approved on its own.
  const ready = load.data?.filter(t => !t.problem && !t.last_error) ?? []
  const chosen = ready.filter(t => picked.has(t.id))
  return (
    <>
      <div className="sticky top-16 z-10 -mx-1 flex min-h-11 flex-wrap items-center gap-x-5 gap-y-1 bg-background px-1 max-md:top-14">
        <SectionTitle count={load.data?.length}>Posts</SectionTitle>
        {ready.length > 1 && (
          <label className="ml-auto flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <Checkbox checked={chosen.length === ready.length} onCheckedChange={v => setPicked(new Set(v ? ready.map(t => t.id) : []))} />
            Select all that are ready
          </label>
        )}
        {chosen.length > 0 && (
          <Button disabled={busy} onClick={() => void approve(chosen)}><Check aria-hidden />Approve {chosen.length} selected</Button>
        )}
      </div>
      {error && <ErrorNote text={error} />}
      <Loaded load={load}>
        {items => !items.length ? <Empty title="No posts are waiting">Drafts from Claude, and posts you send for approval, wait here.</Empty> : items.map(t => (
          <PostCard key={t.id} target={t} stamped={stamped.has(t.id)} select={ready.length > 1 && ready.includes(t) && (
            <Checkbox checked={picked.has(t.id)} aria-label={`Select ${t.accounts.name}`} onCheckedChange={v => pick(t.id, !!v)} />
          )}>
            {t.problem && <Note>{t.problem}</Note>}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button disabled={busy || !!t.problem} onClick={() => void approve([t])}><Check aria-hidden />Approve</Button>
              <Button asChild variant="outline"><Link to={`/compose/${t.post_id}`}>Edit</Link></Button>
              <Button variant="ghost" className="text-stop hover:bg-stop-soft hover:text-stop" disabled={busy} onClick={() => void reject(t)}>Reject</Button>
            </div>
          </PostCard>
        ))}
      </Loaded>
    </>
  )
}

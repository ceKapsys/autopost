import { useState } from 'react'
import { run, supabase } from './lib/supabase'
import { formatInZone } from './lib/time'
import { useAction } from './lib/useAction'
import { ErrorNote } from './ui'

export const CATEGORIES = {
  question: 'Question', lead: 'Lead', praise: 'Praise', complaint: 'Complaint', spam: 'Spam', sensitive: 'Sensitive', unknown: 'Not sorted',
}
type ReplyStatus = 'pending_approval' | 'approved' | 'sending' | 'sent' | 'failed' | 'needs_check' | 'rejected'
type Draft = {
  id: string; text: string; source: 'claude' | 'rule' | 'human'; status: ReplyStatus; revision: number
  approved_by: string | null; last_error: string | null; created_at: string; sent_at: string | null
}
export type Comment = {
  id: string; platform_comment_id: string; parent_platform_comment_id: string | null
  author_name: string; text: string; commented_at: string
  category: keyof typeof CATEGORIES; status: 'new' | 'drafted' | 'replied' | 'flagged' | 'ignored'; flag_reason: string | null
  accounts: { id: string; name: string; status: string; brands: { id: string; timezone: string } }
  post_targets: { final_text: string } | null
  reply_drafts: Draft[]
  parent?: { author_name: string; text: string }
}

/** The newest 100 comments that pass the filter, with their replies and what they answer. */
export async function loadComments(filter: (q: any) => any, withDraftOnly = false): Promise<Comment[]> {
  const comments = await run<Comment[]>(filter(supabase.from('comments').select(`id, platform_comment_id, parent_platform_comment_id,
    author_name, text, commented_at, category, status, flag_reason,
    accounts!inner(id, name, status, brands!inner(id, timezone)), post_targets(final_text),
    reply_drafts${withDraftOnly ? '!inner' : ''}(id, text, source, status, revision, approved_by, last_error, created_at, sent_at)`))
    .order('commented_at', { ascending: false }).limit(100))
  const wanted = [...new Set(comments.flatMap(c => c.parent_platform_comment_id ?? []))]
  if (!wanted.length) return comments
  const parents = await run(supabase.from('comments').select('account_id, platform_comment_id, author_name, text')
    .in('platform_comment_id', wanted).returns<{ account_id: string; platform_comment_id: string; author_name: string; text: string }[]>())
  return comments.map(c => ({
    ...c, parent: parents.find(p => p.account_id === c.accounts.id && p.platform_comment_id === c.parent_platform_comment_id),
  }))
}

const draftOf = (c: Comment) =>
  c.reply_drafts.filter(d => d.status !== 'rejected').sort((a, b) => b.created_at.localeCompare(a.created_at))[0] as Draft | undefined

/** Changes whenever the stored reply does, so a card never keeps showing older text. */
export const cardKey = (c: Comment) => { const d = draftOf(c); return `${c.id} ${d?.id} ${d?.revision} ${d?.status}` }

const SOURCE = { claude: 'Drafted by Claude', rule: 'Suggested by a rule', human: 'Written by you' }

export function CommentCard({ comment: c, reload }: { comment: Comment; reload: () => Promise<void> }) {
  const draft = draftOf(c)
  const [text, setText] = useState(draft?.text ?? '')
  const [flagging, setFlagging] = useState(false)
  const [reason, setReason] = useState('')
  const { busy, error, act } = useAction()
  const zone = c.accounts.brands.timezone
  const open = c.status !== 'replied' && c.status !== 'ignored' && (!draft || ['pending_approval', 'failed'].includes(draft.status))

  const doThen = (fn: () => Promise<unknown>) => act(async () => { await fn(); await reload() })
  const save = (p_approve: boolean) => doThen(() => run(supabase.rpc('save_reply', {
    p_comment: c.id, p_text: text.trim(), p_approve, p_reply: draft?.id ?? null, p_revision: draft?.revision ?? null,
  })))
  const status = (p_status: 'new' | 'flagged' | 'ignored', p_reason: string | null = null) =>
    doThen(() => run(supabase.rpc('set_comment_status', { p_comment: c.id, p_status, p_reason })))
  const reply = (fn: string, args: Record<string, unknown>) => doThen(() => run(supabase.rpc(fn, args)))

  return (
    <article className="card space-y-3" aria-label={`${c.author_name}: ${c.text.slice(0, 60)}`}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium break-words">{c.author_name || 'Name not given'}</p>
          <p className="text-sm text-muted">{c.accounts.name} · {formatInZone(c.commented_at, zone)}</p>
        </div>
        <select aria-label="Category" value={c.category} disabled={busy}
          className={`min-h-11 shrink-0 rounded-lg border border-line px-2 text-sm font-medium ${['complaint', 'sensitive'].includes(c.category) ? 'bg-stop-soft text-stop' : 'bg-card'}`}
          onChange={e => void doThen(() => run(supabase.from('comments').update({ category: e.target.value }).eq('id', c.id).select('id')))}>
          {Object.entries(CATEGORIES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </header>
      {c.post_targets && <p className="line-clamp-2 text-sm break-words text-muted">On your post: {c.post_targets.final_text}</p>}
      {c.parent && <p className="line-clamp-2 text-sm break-words text-muted">Answering {c.parent.author_name}: {c.parent.text}</p>}
      <p className="text-lg break-words whitespace-pre-line">{c.text || 'No text, only a picture or sticker'}</p>
      {c.status === 'flagged' && <p className="rounded-lg bg-stop-soft p-3 text-stop">Flagged{c.flag_reason && `: ${c.flag_reason}`}</p>}

      {draft?.last_error && <p className="text-stop">{draft.last_error}</p>}
      {open && (
        <>
          {c.category === 'sensitive' && (
            <p className="rounded-lg bg-wait-soft p-3 text-wait">
              Only invite them to write privately. Don't confirm that they are a patient or mention any details.
            </p>
          )}
          <label className="block space-y-1">
            <span className="text-sm text-muted">{draft ? SOURCE[draft.source] : 'Reply'}</span>
            <textarea className="field" rows={3} maxLength={2000} value={text} placeholder="Write a reply" onChange={e => setText(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => void save(true)}>Approve and send</button>
            {text.trim() && text.trim() !== draft?.text && <button className="btn" disabled={busy} onClick={() => void save(false)}>Save draft</button>}
            <button className="btn" disabled={busy} onClick={() => void status('ignored')}>No reply needed</button>
            {c.status === 'flagged'
              ? <button className="btn" disabled={busy} onClick={() => void status('new')}>Remove flag</button>
              : !flagging && <button className="btn btn-stop" disabled={busy} onClick={() => setFlagging(true)}>Flag</button>}
          </div>
          {flagging && c.status !== 'flagged' && (
            <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void status('flagged', reason) }}>
              <input className="field min-w-48 flex-1" aria-label="Reason" placeholder="Reason (optional)" maxLength={1000} autoFocus
                value={reason} onChange={e => setReason(e.target.value)} />
              <button className="btn btn-stop" disabled={busy}>Flag it</button>
              <button type="button" className="btn" onClick={() => setFlagging(false)}>Cancel</button>
            </form>
          )}
        </>
      )}

      {draft && !open && draft.status !== 'pending_approval' && draft.status !== 'failed' && (
        <div className="space-y-2 rounded-lg bg-brand-soft p-3">
          <p className="text-sm font-medium text-brand">
            {draft.status === 'sent' ? `Sent${draft.sent_at ? ` ${formatInZone(draft.sent_at, zone)}` : ''}`
              : draft.status === 'needs_check' ? 'Not confirmed'
              : c.accounts.status !== 'active' ? 'Approved, waiting for the account to be reconnected'
              : 'Approved, goes out within about a minute'}
            {!draft.approved_by && ' · automatic'}
          </p>
          <p className="break-words whitespace-pre-line">{draft.text}</p>
          {draft.status === 'approved' && (
            <button className="btn" disabled={busy} onClick={() => void reply('set_reply_status', { reply_id: draft.id, new_status: 'pending_approval' })}>Take back</button>
          )}
          {draft.status === 'needs_check' && (
            <>
              <p>Look at the comment on {c.accounts.name}. Is this reply there?</p>
              <div className="flex flex-wrap gap-2">
                <button className="btn" disabled={busy} onClick={() => void reply('resolve_reply_check', { p_reply: draft.id, p_was_sent: true })}>Yes, it was sent</button>
                <button className="btn" disabled={busy} onClick={() => void reply('resolve_reply_check', { p_reply: draft.id, p_was_sent: false })}>No, it is not there</button>
              </div>
            </>
          )}
        </div>
      )}
      {c.status === 'replied' && draft?.status !== 'sent' && <p className="text-sm text-muted">You answered this on the platform.</p>}
      {c.status === 'ignored' && <button className="btn" disabled={busy} onClick={() => void status('new')}>Reopen</button>}
      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center text-muted">This person asked to have their data deleted</summary>
        <p>{c.author_name ? `Deletes every comment by ${c.author_name} on this platform` : 'The platform did not say who wrote this, so this deletes only this comment'},
          with your replies as stored here and the traces in the change log. It cannot be undone. Nothing changes on the platform itself.</p>
        <button className="btn btn-stop mt-2" disabled={busy} onClick={() => {
          if (confirm(`Delete everything stored about ${c.author_name || 'this person'}? This cannot be undone.`)) {
            void doThen(() => run(supabase.rpc('forget_person', { p_comment: c.id })))
          }
        }}>Delete their data</button>
      </details>
      {error && <ErrorNote text={error} />}
    </article>
  )
}

import { cn } from 'cn'
import { CornerDownRight, Flag, MoreHorizontal, Send } from 'lucide-react'
import { useState } from 'react'
import { HoldToConfirm } from '@/components/motion/hold-to-confirm'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { PlatformMark } from '@/components/PlatformMark'
import { run, supabase } from './lib/supabase'
import { formatInZone } from './lib/time'
import type { Platform } from './lib/types'
import { useAction } from './lib/useAction'
import { Confirm, ErrorNote, Note, say } from './ui'

export const CATEGORIES = {
  question: 'Question', lead: 'Lead', praise: 'Praise', complaint: 'Complaint', spam: 'Spam', sensitive: 'Sensitive', unknown: 'Not sorted',
}
type ReplyStatus = 'pending_approval' | 'approved' | 'sending' | 'sent' | 'failed' | 'needs_check' | 'rejected'
export type Draft = {
  id: string; text: string; source: 'claude' | 'rule' | 'human'; status: ReplyStatus; revision: number
  approved_by: string | null; last_error: string | null; created_at: string; sent_at: string | null
}
export type Comment = {
  id: string; platform_comment_id: string; parent_platform_comment_id: string | null
  author_name: string; text: string; commented_at: string
  category: keyof typeof CATEGORIES; status: 'new' | 'drafted' | 'replied' | 'flagged' | 'ignored'; flag_reason: string | null
  accounts: { id: string; name: string; platform: Platform; status: string; brands: { id: string; timezone: string } }
  post_targets: { final_text: string } | null
  reply_drafts: Draft[]
  parent?: { author_name: string; text: string }
}

/** The newest 100 comments that pass the filter, with their replies and what they answer. */
export async function loadComments(filter: (q: any) => any, withDraftOnly = false): Promise<Comment[]> {
  const comments = await run<Comment[]>(filter(supabase.from('comments').select(`id, platform_comment_id, parent_platform_comment_id,
    author_name, text, commented_at, category, status, flag_reason,
    accounts!inner(id, name, platform, status, brands!inner(id, timezone)), post_targets(final_text),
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

export const draftOf = (c: Comment) =>
  c.reply_drafts.filter(d => d.status !== 'rejected').sort((a, b) => b.created_at.localeCompare(a.created_at))[0] as Draft | undefined

/** Changes whenever the stored reply does, so a card never keeps showing older text. */
export const cardKey = (c: Comment) => { const d = draftOf(c); return `${c.id} ${d?.id} ${d?.revision} ${d?.status}` }

const SOURCE = { claude: 'Drafted by Claude', rule: 'Suggested by a rule', human: 'Written by you' }

/** What came of the reply, in one line. */
export const replyState = (c: Comment, d: Draft) =>
  d.status === 'sent' ? `Sent${d.sent_at ? ` ${formatInZone(d.sent_at, c.accounts.brands.timezone)}` : ''}`
    : d.status === 'needs_check' ? 'Not confirmed'
    : c.accounts.status !== 'active' ? 'Approved, waiting for the account to be reconnected'
    : 'Approved, goes out within about a minute'

export function Initial({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden className={cn('grid size-10 shrink-0 place-items-center rounded-full bg-stamp-soft font-semibold text-primary', className)}>
      {[...name.trim()][0]?.toUpperCase() ?? '?'}
    </span>
  )
}

export function CommentCard({ comment: c, reload }: { comment: Comment; reload: () => Promise<void> }) {
  const draft = draftOf(c)
  const [text, setText] = useState(draft?.text ?? '')
  const [flagging, setFlagging] = useState(false)
  const [forgetting, setForgetting] = useState(false)
  const [reason, setReason] = useState('')
  const { busy, error, act } = useAction()
  const zone = c.accounts.brands.timezone
  const open = c.status !== 'replied' && c.status !== 'ignored' && (!draft || ['pending_approval', 'failed'].includes(draft.status))

  const doThen = (fn: () => Promise<unknown>, done?: string) => act(async () => { await fn(); if (done) say(done); await reload() })
  const save = (p_approve: boolean) => doThen(() => run(supabase.rpc('save_reply', {
    p_comment: c.id, p_text: text.trim(), p_approve, p_reply: draft?.id ?? null, p_revision: draft?.revision ?? null,
  })), p_approve ? 'Reply approved' : 'Draft saved')
  const status = (p_status: 'new' | 'flagged' | 'ignored', p_reason: string | null = null) =>
    doThen(() => run(supabase.rpc('set_comment_status', { p_comment: c.id, p_status, p_reason })))
  const reply = (fn: string, args: Record<string, unknown>) => doThen(() => run(supabase.rpc(fn, args)))

  return (
    <article className="sheet space-y-4 p-5 max-md:p-4" aria-label={`${c.author_name}: ${c.text.slice(0, 60)}`}>
      <header className="flex flex-wrap items-center gap-3">
        <Initial name={c.author_name} />
        <div className="min-w-0 flex-1 max-sm:basis-1/2">
          <p className="font-semibold break-words">{c.author_name || 'Name not given'}</p>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <PlatformMark platform={c.accounts.platform} className="size-4" /><span className="truncate">{c.accounts.name} · {formatInZone(c.commented_at, zone)}</span>
          </p>
        </div>
        <Select value={c.category} disabled={busy}
          onValueChange={category => void doThen(() => run(supabase.from('comments').update({ category }).eq('id', c.id).select('id')))}>
          <SelectTrigger size="sm" aria-label="Category" className={cn('max-sm:order-last max-sm:ml-13', ['complaint', 'sensitive'].includes(c.category) && 'border-transparent bg-stop-soft text-stop')}><SelectValue /></SelectTrigger>
          <SelectContent position="popper">{Object.entries(CATEGORIES).map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}</SelectContent>
        </Select>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="More"><MoreHorizontal /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {open && c.status !== 'flagged' && <DropdownMenuItem onSelect={() => setFlagging(true)}>Flag this comment</DropdownMenuItem>}
            <DropdownMenuItem variant="destructive" onSelect={() => setForgetting(true)}>Delete this person's data</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div className="space-y-2">
        {c.post_targets && <Context>On your post: {c.post_targets.final_text}</Context>}
        {c.parent && <Context>Answering {c.parent.author_name}: {c.parent.text}</Context>}
        <p className="max-w-[60ch] text-xl leading-relaxed break-words whitespace-pre-line">{c.text || 'No text, only a picture or sticker'}</p>
      </div>
      {c.status === 'flagged' && (
        <Note tone="stop" className="flex items-center gap-3">
          <Flag className="size-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1 break-words">Flagged{c.flag_reason && `: ${c.flag_reason}`}</span>
          <Button variant="stop" size="sm" disabled={busy} onClick={() => void status('new')}>Remove flag</Button>
        </Note>
      )}
      {flagging && c.status !== 'flagged' && (
        <form className="flex flex-wrap gap-2 rounded-xl bg-muted p-3" onSubmit={e => { e.preventDefault(); void status('flagged', reason) }}>
          <Input className="min-w-48 flex-1" aria-label="Reason" placeholder="Reason (optional)" maxLength={1000} autoFocus
            value={reason} onChange={e => setReason(e.target.value)} />
          <Button variant="stop" disabled={busy}>Flag it</Button>
          <Button type="button" variant="ghost" onClick={() => setFlagging(false)}>Cancel</Button>
        </form>
      )}

      {draft?.last_error && <Note tone="stop">{draft.last_error}</Note>}
      {open && (
        <div className="space-y-3">
          {c.category === 'sensitive' && <Note>Only invite them to write privately. Don't confirm that they are a patient or mention any details.</Note>}
          <label className="block space-y-1.5">
            <span className="block text-sm text-muted-foreground">{draft ? SOURCE[draft.source] : 'Reply'}</span>
            <Textarea className="min-h-24" maxLength={2000} value={text} placeholder="Write a reply" onChange={e => setText(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !text.trim()} onClick={() => void save(true)}><Send aria-hidden />Approve and send</Button>
            {text.trim() && text.trim() !== draft?.text && <Button variant="outline" disabled={busy} onClick={() => void save(false)}>Save draft</Button>}
            <Button variant="ghost" disabled={busy} onClick={() => void status('ignored')}>No reply needed</Button>
          </div>
        </div>
      )}

      {draft && !open && draft.status !== 'pending_approval' && draft.status !== 'failed' && (
        <div className="ml-6 space-y-2 rounded-xl bg-stamp-soft p-4 max-md:ml-0">
          <p className="text-sm font-medium text-primary">{replyState(c, draft)}{!draft.approved_by && ' · automatic'}</p>
          <p className="break-words whitespace-pre-line">{draft.text}</p>
          {draft.status === 'approved' && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void reply('set_reply_status', { reply_id: draft.id, new_status: 'pending_approval' })}>Take back</Button>
          )}
          {draft.status === 'needs_check' && (
            <>
              <p>Look at the comment on {c.accounts.name}. Is this reply there?</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => void reply('resolve_reply_check', { p_reply: draft.id, p_was_sent: true })}>Yes, it was sent</Button>
                <Button variant="outline" disabled={busy} onClick={() => void reply('resolve_reply_check', { p_reply: draft.id, p_was_sent: false })}>No, it is not there</Button>
              </div>
            </>
          )}
        </div>
      )}
      {c.status === 'replied' && draft?.status !== 'sent' && <p className="text-sm text-muted-foreground">You answered this on the platform.</p>}
      {c.status === 'ignored' && <Button variant="outline" disabled={busy} onClick={() => void status('new')}>Reopen</Button>}
      {error && <ErrorNote text={error} />}

      <Confirm open={forgetting} onOpenChange={setForgetting} title={`Delete everything stored about ${c.author_name || 'this person'}?`}
        onConfirm={() => {}} action={(
          <HoldToConfirm className="border border-stop/35 text-stop max-md:w-full" fillClassName="bg-stop" confirmedLabel="Deleting…" disabled={busy}
            onConfirm={() => void doThen(() => run(supabase.rpc('forget_person', { p_comment: c.id })), 'Their data is deleted').then(() => setForgetting(false))}>Hold to delete</HoldToConfirm>
        )}>
        <p>Use this when a person asks you to delete their data. {c.author_name ? `It deletes every comment by ${c.author_name} on this platform` : 'The platform did not say who wrote this, so it deletes only this comment'},
          with your replies as stored here and the traces in the change log.</p>
        <p className="mt-2">It cannot be undone. Nothing changes on the platform itself.</p>
      </Confirm>
    </article>
  )
}

const Context = ({ children }: { children: React.ReactNode }) => (
  <p className="flex gap-2 text-sm text-muted-foreground"><CornerDownRight className="mt-0.5 size-4 shrink-0" aria-hidden /><span className="line-clamp-2 break-words">{children}</span></p>
)

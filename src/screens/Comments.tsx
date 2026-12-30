import { cn } from 'cn'
import { ArrowLeft, Flag, RefreshCw, TriangleAlert } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { useSearchParams } from 'react-router'
import { PillTabs } from '@/components/motion/pill-tabs'
import { PlatformMark } from '@/components/PlatformMark'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { BrandScope, useBrand } from '../Brand'
import { CATEGORIES, type Comment, CommentCard, cardKey, draftOf, Initial, loadComments } from '../CommentCard'
import { run, supabase } from '../lib/supabase'
import { formatInZone } from '../lib/time'
import type { Account } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { useMedia } from '../lib/useMedia'
import { Empty, ErrorNote, Loaded, Page } from '../ui'

const SHOW = { open: 'To answer', flagged: 'Flagged', problems: 'Problems', done: 'Done' }
type Show = keyof typeof SHOW
type Watched = Account & { comment_sync: { synced_at: string | null; error: string | null } | null }

export function Comments() {
  return <Page title="Comments" width="max-w-[1440px]"><BrandScope><Inbox /></BrandScope></Page>
}

function Inbox() {
  const [params, setParams] = useSearchParams()
  const show = (Object.keys(SHOW).includes(params.get('show') ?? '') ? params.get('show') : 'open') as Show
  const category = params.get('category') ?? ''
  const account = params.get('account') ?? ''
  const set = (k: string, v: string) => setParams(p => { p.delete('c'); if (v) p.set(k, v); else p.delete(k); return p }, { replace: true })
  const brand = useBrand()
  const accounts = useLoad(() => run(supabase.from('accounts').select('id, name, platform, status, is_test, comment_sync(synced_at, error)')
    .eq('brand_id', brand.id).neq('status', 'disconnected').in('platform', ['facebook', 'instagram']).order('platform')
    .overrideTypes<Watched[], { merge: false }>()))

  return (
    <>
      <div className={cn('flex flex-wrap items-center gap-2', params.get('c') && 'max-lg:hidden')}>
        <PillTabs label="Show" className="max-md:w-full [&>button]:max-md:flex-1" value={show} onValueChange={v => set('show', v)}
          tabs={Object.entries(SHOW).map(([id, label]) => ({ id, label }))} />
        <Filter label="Category filter" all="All kinds" value={category} onChange={v => set('category', v)} options={Object.entries(CATEGORIES)} />
        <Filter label="Account filter" all="All accounts" value={account} onChange={v => set('account', v)} options={accounts.data?.map(a => [a.id, a.name]) ?? []} />
      </div>
      <List key={`${show} ${category} ${account}`} show={show} category={category} account={account}>
        {reload => (
          <Loaded load={accounts} lines={1}>
            {list => <Collect accounts={list} reload={async () => { await Promise.all([accounts.reload(), reload()]) }} />}
          </Loaded>
        )}
      </List>
    </>
  )
}

function Filter({ label, all, value, onChange, options }: { label: string; all: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <Select value={value || 'all'} onValueChange={v => onChange(v === 'all' ? '' : v)}>
      <SelectTrigger aria-label={label} className="max-w-60 min-w-0 max-md:flex-1"><SelectValue /></SelectTrigger>
      <SelectContent position="popper">
        <SelectItem value="all">{all}</SelectItem>
        {options.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

/** The comments on the left and the open one on the right. On a phone, one after the other. */
function List({ show, category, account, children }: {
  show: Show; category: string; account: string; children: (reload: () => Promise<void>) => ReactNode
}) {
  const brand = useBrand()
  const narrow = useMedia('(max-width: 1023px)')
  const [params, setParams] = useSearchParams()
  const open = params.get('c')
  const pick = (id?: string) => setParams(p => { if (id) p.set('c', id); else p.delete('c'); return p }, { replace: true })
  const load = useLoad(() => loadComments(q => {
    let f = q.eq('accounts.brand_id', brand.id)
    if (show === 'open') f = f.in('status', ['new', 'drafted'])
    if (show === 'flagged') f = f.eq('status', 'flagged')
    if (show === 'done') f = f.in('status', ['replied', 'ignored'])
    if (show === 'problems') f = f.in('reply_drafts.status', ['failed', 'needs_check'])
    if (category) f = f.eq('category', category)
    if (account) f = f.eq('account_id', account)
    return f
  }, show === 'problems'))
  const items = load.data ?? []
  // When the open comment is answered and leaves the list, the next one takes its place.
  const [spot, setSpot] = useState(0)
  const current = items.find(c => c.id === open) ?? (narrow ? undefined : items[Math.min(spot, items.length - 1)])

  if (narrow && current) {
    return (
      <>
        <Button variant="ghost" className="-ml-2" onClick={() => pick()}><ArrowLeft aria-hidden />All comments</Button>
        <CommentCard key={cardKey(current)} comment={current} reload={load.reload} />
      </>
    )
  }
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(320px,2fr)_minmax(0,3fr)]">
      <div className="space-y-4">
        <Loaded load={load}>
          {list => list.length ? (
            <ul className="sheet divide-y overflow-hidden lg:max-h-[calc(100dvh-17rem)] lg:overflow-y-auto">
              {list.map((c, i) => (
                <li key={c.id}><Row comment={c} zone={brand.timezone} chosen={!narrow && c.id === current?.id} pick={() => { setSpot(i); pick(c.id) }} /></li>
              ))}
            </ul>
          ) : <Empty title={show === 'open' ? 'Nothing to answer' : 'Nothing here'} />}
        </Loaded>
        {children(load.reload)}
      </div>
      <div className="lg:sticky lg:top-22">
        {current && <CommentCard key={cardKey(current)} comment={current} reload={load.reload} />}
      </div>
    </div>
  )
}

function Row({ comment: c, zone, chosen, pick }: { comment: Comment; zone: string; chosen: boolean; pick: () => void }) {
  const draft = draftOf(c)
  const alarm = ['complaint', 'sensitive'].includes(c.category)
  return (
    <button aria-current={chosen || undefined} onClick={pick}
      className={cn('flex w-full cursor-pointer gap-3 px-4 py-3.5 text-left transition-colors focus-visible:-outline-offset-2', chosen ? 'bg-stamp-soft' : 'hover:bg-muted')}>
      <Initial name={c.author_name} className={cn('size-9 text-sm', chosen && 'bg-card')} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate font-semibold">{c.author_name || 'Name not given'}</span>
          <span className="ml-auto shrink-0 text-[13px] text-muted-foreground tabular-nums">{formatInZone(c.commented_at, zone).split(' ').slice(1).join(' ')}</span>
        </span>
        <span className="line-clamp-2 break-words">{c.text || 'No text, only a picture or sticker'}</span>
        <span className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <PlatformMark platform={c.accounts.platform} className="size-3.5" />
          <span className={cn(alarm && 'font-medium text-stop')}>{CATEGORIES[c.category as keyof typeof CATEGORIES]}</span>
          {c.status === 'flagged' && <span className="flex items-center gap-1 text-stop"><Flag className="size-3.5" aria-hidden />Flagged</span>}
          {draft?.status === 'pending_approval' && <span className="text-wait">· Reply drafted</span>}
          {draft && ['failed', 'needs_check'].includes(draft.status) && <span className="flex items-center gap-1 text-stop"><TriangleAlert className="size-3.5" aria-hidden />{draft.status === 'failed' ? 'Not sent' : 'Not confirmed'}</span>}
        </span>
      </span>
    </button>
  )
}

function Collect({ accounts, reload }: { accounts: Watched[]; reload: () => Promise<void> }) {
  const { timezone } = useBrand()
  const { busy, error, act } = useAction()
  const tests = accounts.filter(a => a.is_test)
  const last = accounts.flatMap(a => a.comment_sync?.synced_at ?? []).sort()[0]
  const check = () => act(async () => {
    await run(supabase.rpc('check_comments_now'))
    await new Promise(r => setTimeout(r, 4000)) // the check runs in the background
    await reload()
  })
  const addTest = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = e.currentTarget
    const f = new FormData(form)
    void act(async () => {
      await run(supabase.rpc('add_test_comment', { p_account: f.get('account'), p_text: f.get('text'), p_author: f.get('author') }))
      form.reset()
    })
  }

  if (!accounts.length) return null
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{last ? `Last checked ${formatInZone(last, timezone)}` : 'Not checked yet'}. Checked every 10 minutes.</p>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void check()}><RefreshCw className={cn(busy && 'animate-spin motion-reduce:animate-none')} aria-hidden />{busy ? 'Working…' : 'Check now'}</Button>
      </div>
      {accounts.filter(a => a.comment_sync?.error).map(a => <ErrorNote key={a.id} text={`${a.name}: ${a.comment_sync!.error}`} />)}
      {error && <ErrorNote text={error} />}
      {tests.length > 0 && (
        <details className="sheet p-4">
          <summary className="cursor-pointer font-medium">Try it with a test comment</summary>
          <form className="mt-3 space-y-2" onSubmit={addTest}>
            <NativeSelect name="account" aria-label="Test account">{tests.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</NativeSelect>
            <Input name="author" aria-label="Name" placeholder="Name, for example Rina" maxLength={100} />
            <Textarea name="text" aria-label="Comment text" placeholder="দাম কত?" rows={2} required maxLength={2000} />
            <Button variant="outline" disabled={busy}>Add test comment</Button>
            <p className="text-sm text-muted-foreground">It appears after the next check.</p>
          </form>
        </details>
      )}
    </div>
  )
}

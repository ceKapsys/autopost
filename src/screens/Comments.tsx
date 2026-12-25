import { type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { BrandScope, useBrand } from '../Brand'
import { CATEGORIES, CommentCard, cardKey, loadComments } from '../CommentCard'
import { run, supabase } from '../lib/supabase'
import { formatInZone } from '../lib/time'
import type { Account } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Empty, ErrorNote, Loaded, Page } from '../ui'

const SHOW = { open: 'To answer', flagged: 'Flagged', problems: 'Problems', done: 'Done' }
type Show = keyof typeof SHOW

export function Comments() {
  return <Page title="Comments"><BrandScope><Inbox /></BrandScope></Page>
}

function Inbox() {
  const [params, setParams] = useSearchParams()
  const show = (Object.keys(SHOW).includes(params.get('show') ?? '') ? params.get('show') : 'open') as Show
  const category = params.get('category') ?? ''
  const account = params.get('account') ?? ''
  const set = (k: string, v: string) => setParams(p => { if (v) p.set(k, v); else p.delete(k); return p }, { replace: true })
  const brand = useBrand()
  const accounts = useLoad(() => run(supabase.from('accounts').select('id, name, platform, status, is_test, comment_sync(synced_at, error)')
    .eq('brand_id', brand.id).neq('status', 'disconnected').neq('platform', 'linkedin').order('platform')
    .overrideTypes<(Account & { comment_sync: { synced_at: string | null; error: string | null } | null })[], { merge: false }>()))

  return (
    <>
      <div className="flex rounded-lg border border-line bg-card" role="group" aria-label="Show">
        {Object.entries(SHOW).map(([k, label]) => (
          <button key={k} aria-pressed={show === k} onClick={() => set('show', k)}
            className={`min-h-11 flex-1 px-1 text-sm font-medium first:rounded-l-lg last:rounded-r-lg sm:text-base ${show === k ? 'bg-brand text-white' : ''}`}>{label}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <select className="field" aria-label="Category filter" value={category} onChange={e => set('category', e.target.value)}>
          <option value="">All kinds</option>
          {Object.entries(CATEGORIES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <select className="field" aria-label="Account filter" value={account} onChange={e => set('account', e.target.value)}>
          <option value="">All accounts</option>
          {accounts.data?.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </div>
      <List key={`${show} ${category} ${account}`} show={show} category={category} account={account}>
        {reload => (
          <Loaded load={accounts}>
            {list => <Collect accounts={list} reload={async () => { await Promise.all([accounts.reload(), reload()]) }} />}
          </Loaded>
        )}
      </List>
    </>
  )
}

function List({ show, category, account, children }: {
  show: Show; category: string; account: string; children: (reload: () => Promise<void>) => React.ReactNode
}) {
  const brand = useBrand()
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
  return (
    <>
      {children(load.reload)}
      <Loaded load={load}>
        {items => items.length
          ? items.map(c => <CommentCard key={cardKey(c)} comment={c} reload={load.reload} />)
          : <Empty title={show === 'open' ? 'Nothing to answer' : 'Nothing here'} />}
      </Loaded>
    </>
  )
}

function Collect({ accounts, reload }: {
  accounts: (Account & { comment_sync: { synced_at: string | null; error: string | null } | null })[]; reload: () => Promise<void>
}) {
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
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">{last ? `Last checked ${formatInZone(last, timezone)}` : 'Not checked yet'}. Checked every 10 minutes.</p>
        <button className="btn" disabled={busy} onClick={() => void check()}>{busy ? 'Working…' : 'Check now'}</button>
      </div>
      {accounts.filter(a => a.comment_sync?.error).map(a => <ErrorNote key={a.id} text={`${a.name}: ${a.comment_sync!.error}`} />)}
      {error && <ErrorNote text={error} />}
      {tests.length > 0 && (
        <details className="card">
          <summary className="min-h-6 cursor-pointer font-medium">Try it with a test comment</summary>
          <form className="mt-3 space-y-2" onSubmit={addTest}>
            <select className="field" name="account" aria-label="Test account">{tests.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
            <input className="field" name="author" aria-label="Name" placeholder="Name, for example Rina" maxLength={100} />
            <textarea className="field" name="text" aria-label="Comment text" placeholder="দাম কত?" rows={2} required maxLength={2000} />
            <button className="btn" disabled={busy}>Add test comment</button>
            <p className="text-sm text-muted">It appears after the next check.</p>
          </form>
        </details>
      )}
    </div>
  )
}

import { useEffect, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { askConnect, go, run, supabase } from '../lib/supabase'
import { PLATFORM, type Platform } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Empty, ErrorNote, Loaded, Page } from '../ui'

type Found = { id: string; platform: Platform; name: string; brand_id: string | null }

/** Sends the owner to Facebook or LinkedIn to allow access. They come back to the screen below. */
export function ConnectButton({ provider, label, main }: { provider: 'meta' | 'linkedin'; label: string; main?: boolean }) {
  const { busy, error, act } = useAction()
  return (
    <>
      <button className={`btn ${main ? 'btn-primary' : ''}`} disabled={busy} onClick={() => void act(async () => {
        go((await askConnect<{ url: string }>({ action: 'start', provider, redirect: `${window.location.origin}/connect` })).url)
      })}>{busy ? 'Opening…' : label}</button>
      {error && <div className="w-full"><ErrorNote text={error} /></div>}
    </>
  )
}

const ALLOWED: Record<string, string> = {
  pages_show_list: 'see your list of Pages', pages_read_engagement: 'read your Pages\' posts', pages_manage_posts: 'publish to your Pages',
  pages_read_user_content: 'read comments on your Pages', pages_manage_engagement: 'answer comments on your Pages',
  instagram_basic: 'see your Instagram accounts', instagram_content_publish: 'publish to Instagram',
  instagram_manage_comments: 'read and answer Instagram comments', business_management: 'see Pages that belong to a business portfolio',
  w_member_social: 'post to your LinkedIn profile',
}

/** Facebook and LinkedIn send the owner back here. */
export function Connect() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  // Kept from the first look at the address, which is then cleaned: the code in it works once and belongs to nobody else.
  const back = useRef({ code: params.get('code'), state: params.get('state'), error: params.get('error') })
  const finishing = useRef<Promise<{ missing: string[] }>>(null)
  useEffect(() => { if (params.size) void navigate('/connect', { replace: true }) }, [params, navigate])

  const load = useLoad(async () => {
    const { code, state, error } = back.current
    if (error) throw new Error('You did not allow access, so nothing was connected.')
    if (code && state) {
      finishing.current ??= askConnect<{ missing: string[] }>({ action: 'finish', code, state })
    }
    const missing = (await finishing.current)?.missing ?? []
    const [found, brands] = await Promise.all([
      run(supabase.rpc('list_found_accounts')) as Promise<Found[]>,
      run(supabase.from('brands').select('id, name').order('created_at').returns<{ id: string; name: string }[]>()),
    ])
    return { found, brands, missing }
  })

  return (
    <Page title="Connect accounts">
      {load.error ? (
        <>
          <ErrorNote text={load.error} />
          <Link className="btn" to="/settings">Back to Settings</Link>
        </>
      ) : <Loaded load={load}>{d => <Choose {...d} />}</Loaded>}
    </Page>
  )
}

function Choose({ found, brands, missing }: { found: Found[]; brands: { id: string; name: string }[]; missing: string[] }) {
  const { busy, error, act } = useAction()
  const navigate = useNavigate()
  if (!found.length) {
    return (
      <Empty title="No accounts found">
        <p>On Facebook, choose the Pages and Instagram accounts when it asks which ones to allow. You need full control of the Page.</p>
        <Link className="btn mt-3" to="/settings">Back to Settings</Link>
      </Empty>
    )
  }
  const save = (f: FormData) => act(async () => {
    const p_choices = found.flatMap(a => f.get(a.id) ? [{ id: a.id, brand_id: f.get(a.id) }] : [])
    if (!p_choices.length) throw new Error('Choose a brand for at least one account.')
    await run(supabase.rpc('connect_accounts', { p_choices }))
    navigate('/settings', { replace: true })
  })
  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)) }}>
      {missing.length > 0 && (
        <div role="alert" className="rounded-xl bg-wait-soft p-4 text-wait">
          <p className="font-medium">You did not allow everything. Without it, this will not work:</p>
          <ul className="list-disc pl-5">{missing.map(m => <li key={m}>{ALLOWED[m] ?? m}</li>)}</ul>
        </div>
      )}
      <p>Choose the brand each account belongs to. Accounts you leave out are not connected.</p>
      {found.map(a => (
        <label key={a.id} className="card block space-y-2">
          <span className="block font-medium break-words">{a.name}</span>
          <span className="block text-sm text-muted">{PLATFORM[a.platform]}{a.brand_id && ' · already used here'}</span>
          <select className="field" name={a.id} defaultValue={a.brand_id ?? ''}>
            <option value="">Do not connect</option>
            {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      ))}
      {error && <ErrorNote text={error} />}
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
    </form>
  )
}

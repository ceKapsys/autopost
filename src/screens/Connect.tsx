import { useEffect, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { PlatformMark } from '@/components/PlatformMark'
import { askConnect, go, run, supabase } from '../lib/supabase'
import { PLATFORM, type Platform } from '../lib/types'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Empty, ErrorNote, Loaded, Note, Page } from '../ui'

type Found = { id: string; platform: Platform; name: string; brand_id: string | null }

/** Sends the owner to Facebook, LinkedIn or Google to allow access. They come back to the screen below. */
export function ConnectButton({ provider, label, main }: { provider: 'meta' | 'linkedin' | 'youtube'; label: string; main?: boolean }) {
  const { busy, error, act } = useAction()
  return (
    <>
      <Button variant={main ? 'default' : 'outline'} disabled={busy} onClick={() => void act(async () => {
        go((await askConnect<{ url: string }>({ action: 'start', provider, redirect: `${window.location.origin}/connect` })).url)
      })}>{busy ? 'Opening…' : label}</Button>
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

/** Why the platform sent the owner back without a code. Its own longer text is not shown: anyone can write that into a link. */
function refusal(error: string) {
  if (['access_denied', 'user_cancelled_login', 'user_cancelled_authorize'].includes(error)) return 'You did not allow access, so nothing was connected.'
  if (error === 'unauthorized_scope_error') {
    return 'LinkedIn refused, because your LinkedIn app is missing a product. Open your app on LinkedIn, then Products, and request both ' +
      '"Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect". Then connect again.'
  }
  return `The platform stopped the sign-in, so nothing was connected.${/^\w{1,60}$/.test(error) ? ` Its reason: ${error}` : ''}`
}

/** Facebook, LinkedIn and Google send the owner back here. */
export function Connect() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  // Kept from the first look at the address, which is then cleaned: the code in it works once and belongs to nobody else.
  const back = useRef({ code: params.get('code'), state: params.get('state'), error: params.get('error') })
  const finishing = useRef<Promise<{ missing: string[] }>>(null)
  useEffect(() => { if (params.size) void navigate('/connect', { replace: true }) }, [params, navigate])

  const load = useLoad(async () => {
    const { code, state, error } = back.current
    if (error) throw new Error(refusal(error))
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
    <Page title="Connect accounts" width="max-w-2xl">
      {load.error ? (
        <>
          <ErrorNote text={load.error} />
          <Button asChild variant="outline"><Link to="/settings">Back to Settings</Link></Button>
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
        <Button asChild variant="outline" className="mt-4"><Link to="/settings">Back to Settings</Link></Button>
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
        <Note role="alert">
          <p className="font-medium">You did not allow everything. Without it, this will not work:</p>
          <ul className="list-disc pl-5">{missing.map(m => <li key={m}>{ALLOWED[m] ?? m}</li>)}</ul>
        </Note>
      )}
      <p>Choose the brand each account belongs to. Accounts you leave out are not connected.</p>
      <div className="sheet divide-y">
        {found.map(a => (
          <label key={a.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 p-4 md:px-5">
            <PlatformMark platform={a.platform} className="size-5" />
            <span className="min-w-0 flex-1">
              <span className="block font-medium break-words">{a.name}</span>
              <span className="block text-sm text-muted-foreground">{PLATFORM[a.platform]}{a.brand_id && ', already used here'}</span>
            </span>
            <NativeSelect wrapperClassName="md:w-64" name={a.id} defaultValue={a.brand_id ?? ''}>
              <option value="">Do not connect</option>
              {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </NativeSelect>
          </label>
        ))}
      </div>
      {error && <ErrorNote text={error} />}
      <Button disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</Button>
    </form>
  )
}

import { type ChangeEvent, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { type Brand, BrandScope, useBrand } from '../Brand'
import { LIMITS, MB, NEARLY_FULL } from '../config'
import { type Media, MEDIA_COLUMNS, uploadMedia } from '../lib/media'
import { run, supabase } from '../lib/supabase'
import { formatInZone, toLocal, toUtc } from '../lib/time'
import { type Account, LOCKED, type Platform, PLATFORM, type Status } from '../lib/types'
import { useAction } from '../lib/useAction'
import { message, useLoad } from '../lib/useLoad'
import { Badge, Thumb } from '../PostCard'
import { Empty, ErrorNote, Loaded, Page } from '../ui'

type Version = {
  on: boolean
  own: string | null // this account's own text, or null to use the main text
  at: string // brand clock, "" when not set
  status?: Status
  error?: string | null
}
type Form = { title: string; text: string; link: string; media: Media[]; versions: Record<string, Version> }
type Loaded = { brand: Brand; accounts: Account[]; form: Form; slots: Record<string, string[]>; storage: number }

const LIMIT: Record<Platform, number> = { facebook: 63206, instagram: 2200, linkedin: 3000 }
const ACCOUNT_COLUMNS = 'id, name, platform, status, is_test'

export function Compose() {
  const { id } = useParams()
  return (
    <Page title={id ? 'Edit post' : 'New post'}>
      {id ? <Existing key={id} id={id} /> : <BrandScope><New /></BrandScope>}
    </Page>
  )
}

async function loadBrand(brand: Brand) {
  const [accounts, storage] = await Promise.all([
    run(supabase.from('accounts').select(ACCOUNT_COLUMNS).eq('brand_id', brand.id).order('platform').returns<Account[]>()),
    run(supabase.rpc('storage_used')) as Promise<number>,
  ])
  const slots = Object.fromEntries(await Promise.all(accounts.map(async a =>
    [a.id, await run(supabase.rpc('free_slots', { p_account: a.id })) as string[]] as const)))
  return { accounts, storage, slots }
}

const UNSAVED = 'unsaved-post'

function New() {
  const brand = useBrand()
  const day = useSearchParams()[0].get('day')
  const load = useLoad(async (): Promise<Loaded> => {
    const rest = await loadBrand(brand)
    const accounts = rest.accounts.filter(a => a.status === 'active')
    const versions = Object.fromEntries(accounts.map(a => {
      const slots = rest.slots[a.id].map(s => toLocal(s, brand.timezone))
      return [a.id, { on: true, own: null, at: day ? slots.find(s => s.startsWith(day)) ?? `${day}T20:00` : slots[0] ?? '' }]
    }))
    const kept = JSON.parse(sessionStorage.getItem(UNSAVED) ?? 'null')
    const form: Form = kept?.brand === brand.id && !day ? { ...kept.form, versions: { ...versions, ...kept.form.versions } }
      : { title: '', text: '', link: '', media: [], versions }
    return { brand, ...rest, accounts, form }
  })
  return <Loaded load={load}>{data => <Editor data={data} />}</Loaded>
}

function Existing({ id }: { id: string }) {
  const load = useLoad(async (): Promise<Loaded> => {
    const post = await run(supabase.from('posts').select(`title, base_text, link_url, brands(id, name, timezone),
      post_media(position, media(${MEDIA_COLUMNS})), post_targets(account_id, final_text, scheduled_at, status, last_error)`)
      .eq('id', id).single().overrideTypes<{
        title: string; base_text: string; link_url: string | null; brands: Brand
        post_media: { position: number; media: Media }[]
        post_targets: { account_id: string; final_text: string; scheduled_at: string | null; status: Status; last_error: string | null }[]
      }, { merge: false }>())
    const brand = post.brands
    const rest = await loadBrand(brand)
    const targets = new Map(post.post_targets.map(t => [t.account_id, t]))
    const accounts = rest.accounts.filter(a => a.status !== 'disconnected' || targets.has(a.id))
    return {
      brand, ...rest, accounts,
      form: {
        title: post.title, text: post.base_text, link: post.link_url ?? '',
        media: post.post_media.sort((a, b) => a.position - b.position).map(m => m.media),
        versions: Object.fromEntries(accounts.map(a => {
          const t = targets.get(a.id)
          return [a.id, t ? {
            on: t.status !== 'cancelled', own: t.final_text === post.base_text ? null : t.final_text,
            at: t.scheduled_at ? toLocal(t.scheduled_at, brand.timezone) : '', status: t.status, error: t.last_error,
          } : { on: false, own: null, at: '' }]
        })),
      },
    }
  })
  // A fresh editor after every save, so it always shows what the database holds.
  return <Loaded load={load}>{data => <Editor key={JSON.stringify(data.form)} id={id} data={data} saved={load.reload} />}</Loaded>
}

function Editor({ id, data, saved }: { id?: string; data: Loaded; saved?: () => Promise<void> }) {
  const { brand, accounts } = data
  const [form, setForm] = useState(data.form)
  const [uploading, setUploading] = useState(0)
  const [uploadErrors, setUploadErrors] = useState<string[]>([])
  const [crop, setCrop] = useState(true)
  const { busy, error, act } = useAction()
  const navigate = useNavigate()
  const note = useLocation().state?.note as string | undefined

  const set = (change: Partial<Form>) => setForm(f => ({ ...f, ...change }))
  const setVersion = (account: string, change: Partial<Version>) =>
    setForm(f => ({ ...f, versions: { ...f.versions, [account]: { ...f.versions[account], ...change } } }))
  const setMedia = (fn: (m: Media[]) => Media[]) => setForm(f => ({ ...f, media: fn(f.media) }))

  useEffect(() => {
    if (!id) sessionStorage.setItem(UNSAVED, JSON.stringify({ brand: brand.id, form }))
  }, [id, brand.id, form])

  if (!accounts.length) {
    return <Empty title="No accounts yet"><Link className="btn btn-primary mt-3" to="/settings">Add one in Settings</Link></Empty>
  }

  const locked = accounts.some(a => LOCKED.includes(form.versions[a.id]?.status as Status))
  const chosen = accounts.filter(a => form.versions[a.id].on)
  const used = data.storage / LIMITS.storage

  async function addFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = [...e.target.files ?? []]
    e.target.value = ''
    setUploadErrors([])
    setUploading(files.length)
    for (const f of files) {
      try {
        const m = await uploadMedia(brand.id, f, crop && accounts.some(a => a.platform === 'instagram'))
        setMedia(list => [...list, m])
      } catch (err) { setUploadErrors(list => [...list, message(err)]) }
      setUploading(n => n - 1)
    }
  }

  const save = (action: 'draft' | 'submit' | 'approve') => act(async () => {
    if (!chosen.length) throw new Error('Choose at least one account.')
    const before = new Map(data.form.media.map(m => [m.id, m.alt_text]))
    for (const m of form.media) {
      if (m.alt_text !== (before.get(m.id) ?? '')) {
        await run(supabase.from('media').update({ alt_text: m.alt_text }).eq('id', m.id).select('id').single())
      }
    }
    const post = await run(supabase.rpc('save_post', {
      p: {
        id, brand_id: brand.id, title: form.title.trim(), base_text: form.text, link_url: form.link.trim(), action,
        media_ids: form.media.map(m => m.id),
        targets: chosen.map(a => {
          const v = form.versions[a.id]
          return { account_id: a.id, final_text: v.own ?? form.text, scheduled_at: v.at ? toUtc(v.at, brand.timezone) : null }
        }),
      },
    })) as string
    sessionStorage.removeItem(UNSAVED)
    const done = { draft: 'Saved.', submit: 'Saved and waiting for approval.', approve: chosen.every(a => a.platform === 'linkedin')
      ? 'Approved. Press Post now on Today when it is time.' : 'Approved and scheduled.' }[action]
    await saved?.()
    navigate(`/compose/${post}`, { replace: true, state: { note: done } })
  })

  return (
    <form className="space-y-5" onSubmit={e => e.preventDefault()}>
      {note && !error && <p role="status" className="rounded-xl bg-brand-soft p-3 text-brand">{note}</p>}
      {locked && <p className="rounded-xl bg-wait-soft p-3 text-wait">Part of this post has gone out or is going out. That part cannot be changed.</p>}

      <label className="block space-y-1">
        <span className="font-medium">Title</span>
        <input className="field" value={form.title} maxLength={200} onChange={e => set({ title: e.target.value })} />
        <span className="block text-sm text-muted">For your calendar only. Not published.</span>
      </label>
      <label className="block space-y-1">
        <span className="font-medium">Text</span>
        <textarea className="field" rows={7} value={form.text} onChange={e => set({ text: e.target.value })} />
      </label>

      <fieldset className="space-y-2">
        <legend className="font-medium">Photos and video</legend>
        {form.media.length > 0 && (
          <ol className="space-y-2">
            {form.media.map((m, i) => (
              <li key={m.id} className="flex gap-3">
                <Thumb item={m} />
                <div className="min-w-0 flex-1 space-y-1">
                  {m.mime_type === 'image/jpeg' ? (
                    <input className="field" aria-label={`Description of photo ${i + 1}`} placeholder="Describe this photo for blind readers"
                      maxLength={1000} value={m.alt_text}
                      onChange={e => setMedia(list => list.map(x => x.id === m.id ? { ...x, alt_text: e.target.value } : x))} />
                  ) : <p className="py-2">Video</p>}
                  <div className="flex gap-2">
                    {i > 0 && <button type="button" className="btn" aria-label={`Move item ${i + 1} earlier`}
                      onClick={() => setMedia(list => { const n = [...list]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n })}>Move up</button>}
                    <button type="button" className="btn" aria-label={`Remove item ${i + 1}`}
                      onClick={() => setMedia(list => list.filter(x => x.id !== m.id))}>Remove</button>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
        <label className={`btn w-full sm:w-auto ${uploading ? 'opacity-50' : 'cursor-pointer'} focus-within:outline-2`}>
          {uploading ? `Uploading ${uploading}…` : 'Add photos or video'}
          <input type="file" className="sr-only" multiple accept="image/*,video/mp4" disabled={uploading > 0} onChange={e => void addFiles(e)} />
        </label>
        {accounts.some(a => a.platform === 'instagram') && (
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 accent-brand" checked={crop} onChange={e => setCrop(e.target.checked)} />
            Crop new photos to fit Instagram (4:5 to 1.91:1)
          </label>
        )}
        {uploadErrors.map(e => <ErrorNote key={e} text={e} />)}
        <p className={`text-sm ${used >= NEARLY_FULL ? 'text-stop' : 'text-muted'}`}>
          Storage: {Math.round(data.storage / MB)} MB of 1,024 MB used.
          {used >= NEARLY_FULL && ' Nearly full: use smaller videos, or wait for published files to be removed.'}
        </p>
      </fieldset>

      {accounts.some(a => a.platform === 'facebook') && (
        <label className="block space-y-1">
          <span className="font-medium">Link (Facebook only)</span>
          <input className="field" type="url" placeholder="https://" value={form.link} onChange={e => set({ link: e.target.value })} />
          {form.link && chosen.some(a => a.platform !== 'facebook') && (
            <span className="block text-sm text-muted">On LinkedIn, write the link in the text. Instagram does not make links in captions work.</span>
          )}
        </label>
      )}

      <h2 className="text-lg font-semibold">Accounts</h2>
      {accounts.map(a => (
        <VersionEditor key={a.id} account={a} version={form.versions[a.id]} form={form} brand={brand}
          slots={data.slots[a.id]} change={c => setVersion(a.id, c)} />
      ))}

      {error && <ErrorNote text={error} />}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy || uploading > 0} onClick={() => void save('approve')}>Approve and schedule</button>
        <button className="btn" disabled={busy || uploading > 0} onClick={() => void save('submit')}>Send for approval</button>
        <button className="btn" disabled={busy || uploading > 0} onClick={() => void save('draft')}>Save</button>
      </div>
      <p className="text-sm text-muted">Any change to an approved post removes its approval.</p>
    </form>
  )
}

function VersionEditor({ account, version: v, form, brand, slots, change }: {
  account: Account; version: Version; form: Form; brand: Brand; slots: string[]; change: (c: Partial<Version>) => void
}) {
  const fixed = LOCKED.includes(v.status as Status)
  const text = v.own ?? form.text
  const limit = LIMIT[account.platform]
  // Counted like the database does: one emoji is one character.
  const length = [...text].length

  return (
    <section className="card space-y-3" aria-label={account.name}>
      <div className="flex items-center gap-3">
        <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3 font-medium">
          <input type="checkbox" className="size-6 shrink-0 accent-brand" checked={v.on} disabled={fixed}
            onChange={e => change({ on: e.target.checked })} />
          <span className="min-w-0 break-words">{account.name}<span className="block text-sm font-normal text-muted">{PLATFORM[account.platform]}</span></span>
        </label>
        {v.status && <Badge status={v.status} />}
      </div>
      {v.error && <p className="text-stop">{v.error}</p>}
      {v.on && (
        <>
          {!fixed && (
            <>
              <label className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="size-5 accent-brand" checked={v.own !== null}
                  onChange={e => change({ own: e.target.checked ? form.text : null })} />
                Use different text for this account
              </label>
              {v.own !== null && (
                <textarea className="field" rows={6} aria-label={`Text for ${account.name}`} value={v.own} onChange={e => change({ own: e.target.value })} />
              )}
              <div className="space-y-2">
                <label className="block space-y-1">
                  <span className="font-medium">Time ({brand.timezone})</span>
                  <input className="field" type="datetime-local" value={v.at} onChange={e => change({ at: e.target.value })} />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn" onClick={() => change({ at: toLocal(new Date(), brand.timezone) })}>Now</button>
                  {slots.slice(0, 3).map(s => (
                    <button key={s} type="button" className="btn" onClick={() => change({ at: toLocal(s, brand.timezone) })}>{formatInZone(s, brand.timezone)}</button>
                  ))}
                </div>
                {account.platform === 'linkedin' && (
                  <p className="text-sm text-muted">LinkedIn does not allow automatic posting. At this time the post waits on Today, and you press Post now.</p>
                )}
              </div>
            </>
          )}
          <p className={`text-sm ${length > limit ? 'font-medium text-stop' : 'text-muted'}`}>
            {length.toLocaleString('en')} of {limit.toLocaleString('en')} characters
          </p>
          <Preview account={account} text={text} form={form} />
        </>
      )}
    </section>
  )
}

function Preview({ account, text, form }: { account: Account; text: string; form: Form }) {
  const picture = form.media.length > 0 && (
    <div className="flex snap-x gap-1 overflow-x-auto">
      {form.media.map(m => <Thumb key={m.id} item={m} className={`max-h-80 snap-start ${form.media.length > 1 ? 'w-4/5' : 'w-full'} shrink-0`} />)}
    </div>
  )
  const words = text && <p className="break-words whitespace-pre-line">{text}</p>
  return (
    <figure className="space-y-2 rounded-lg border border-line bg-page p-3">
      <figcaption className="text-sm text-muted">Preview, not exact</figcaption>
      <p className="font-medium">{account.name}</p>
      {account.platform === 'instagram' ? <>{picture}{words}</> : <>{words}{picture}</>}
      {account.platform === 'facebook' && form.link && <p className="break-all text-sm text-brand">{form.link}</p>}
      {!text && !picture && !form.link && <p className="text-muted">Nothing to show yet</p>}
    </figure>
  )
}

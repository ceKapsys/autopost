import { cn } from 'cn'
import { ArrowUp, Check, ImagePlus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { PillTabs } from '@/components/motion/pill-tabs'
import { PlatformMark } from '@/components/PlatformMark'
import { Postmark } from '@/components/Postmark'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { type Brand, BrandScope, useBrand } from '../Brand'
import { LIMITS, MB, NEARLY_FULL } from '../config'
import { type Media, MEDIA_COLUMNS, uploadMedia } from '../lib/media'
import { run, supabase } from '../lib/supabase'
import { formatInZone, toLocal, toUtc } from '../lib/time'
import { type Account, LOCKED, type Platform, PLATFORM, type Status } from '../lib/types'
import { useAction } from '../lib/useAction'
import { message, useLoad } from '../lib/useLoad'
import { StatusBadge, Thumb } from '../PostCard'
import { Empty, ErrorNote, Field, Loaded, Note, Page, SectionTitle } from '../ui'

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
  const [shown, setShown] = useState('')
  const [over, setOver] = useState(false)

  const set = (change: Partial<Form>) => setForm(f => ({ ...f, ...change }))
  const setVersion = (account: string, change: Partial<Version>) =>
    setForm(f => ({ ...f, versions: { ...f.versions, [account]: { ...f.versions[account], ...change } } }))
  const setMedia = (fn: (m: Media[]) => Media[]) => setForm(f => ({ ...f, media: fn(f.media) }))

  useEffect(() => {
    if (!id) sessionStorage.setItem(UNSAVED, JSON.stringify({ brand: brand.id, form }))
  }, [id, brand.id, form])

  if (!accounts.length) {
    return <Empty title="No accounts yet"><Button asChild className="mt-4"><Link to="/settings">Add one in Settings</Link></Button></Empty>
  }

  const locked = accounts.some(a => LOCKED.includes(form.versions[a.id]?.status as Status))
  const chosen = accounts.filter(a => form.versions[a.id].on)
  const used = data.storage / LIMITS.storage

  async function addFiles(files: File[]) {
    if (!files.length || uploading) return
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

  const looking = chosen.find(a => a.id === shown) ?? chosen[0]
  const at = (a: Account) => { const v = form.versions[a.id]; return v.at ? toUtc(v.at, brand.timezone) : null }
  return (
    <form className="grid grid-cols-1 items-start gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]" onSubmit={e => e.preventDefault()}>
      <div className="space-y-6">
        {note && !error && <Note tone="good" role="status">{note}</Note>}
        {locked && <Note>Part of this post has gone out or is going out. That part cannot be changed.</Note>}

        <section className="sheet space-y-5 p-5 max-md:p-4" aria-label="Post">
          <Field label="Text">
            <Textarea className="min-h-44 leading-relaxed md:text-base" value={form.text} onChange={e => set({ text: e.target.value })} />
          </Field>

          <fieldset className="space-y-3">
            <legend className="mb-1.5 font-medium">Photos and video</legend>
            {form.media.length > 0 && (
              <ol className="grid gap-3 xl:grid-cols-2">
                {form.media.map((m, i) => (
                  <li key={m.id} className="flex gap-3">
                    <Thumb item={m} className="size-24" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      {m.mime_type === 'image/jpeg' ? (
                        <Input aria-label={`Description of photo ${i + 1}`} placeholder="Describe it for blind readers"
                          maxLength={1000} value={m.alt_text}
                          onChange={e => setMedia(list => list.map(x => x.id === m.id ? { ...x, alt_text: e.target.value } : x))} />
                      ) : <p className="py-2">Video</p>}
                      <div className="flex gap-1">
                        {i > 0 && <Button type="button" variant="ghost" size="sm" aria-label={`Move item ${i + 1} earlier`}
                          onClick={() => setMedia(list => { const n = [...list]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n })}><ArrowUp aria-hidden />Move up</Button>}
                        <Button type="button" variant="ghost" size="sm" aria-label={`Remove item ${i + 1}`}
                          onClick={() => setMedia(list => list.filter(x => x.id !== m.id))}><X aria-hidden />Remove</Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <label onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
              onDrop={e => { e.preventDefault(); setOver(false); void addFiles([...e.dataTransfer.files]) }}
              className={cn('flex cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-dashed border-input px-4 py-5 transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring hover:bg-muted',
                over && 'border-primary bg-stamp-soft', uploading > 0 && 'opacity-60')}>
              <ImagePlus className="size-5 text-primary" aria-hidden />
              <span className="font-medium">{uploading ? `Uploading ${uploading}…` : 'Add photos or video'}</span>
              <span className="text-sm text-muted-foreground max-lg:hidden">or drop them here</span>
              <input type="file" className="sr-only" multiple accept="image/*,video/mp4" disabled={uploading > 0}
                onChange={e => { const files = [...e.target.files ?? []]; e.target.value = ''; void addFiles(files) }} />
            </label>
            {accounts.some(a => a.platform === 'instagram') && (
              <Tick checked={crop} onChange={setCrop}>Crop new photos to fit Instagram (4:5 to 1.91:1)</Tick>
            )}
            {uploadErrors.map(e => <ErrorNote key={e} text={e} />)}
            <p className={cn('text-sm', used >= NEARLY_FULL ? 'text-stop' : 'text-muted-foreground')}>
              Storage: {Math.round(data.storage / MB)} MB of 1,024 MB used. Files are deleted a day after the post is out.
              {used >= NEARLY_FULL && ' Nearly full: use smaller videos, or wait for published files to be removed.'}
            </p>
          </fieldset>

          <div className="grid gap-5 xl:grid-cols-2">
            <Field label="Title" hint="For your calendar only. Not published.">
              <Input value={form.title} maxLength={200} onChange={e => set({ title: e.target.value })} />
            </Field>
            {accounts.some(a => a.platform === 'facebook') && (
              <Field label="Link (Facebook only)" hint={form.link && chosen.some(a => a.platform !== 'facebook')
                && 'On LinkedIn, write the link in the text. Instagram does not make links in captions work.'}>
                <Input type="url" placeholder="https://" value={form.link} onChange={e => set({ link: e.target.value })} />
              </Field>
            )}
          </div>
        </section>

        <section className="space-y-3">
          <SectionTitle>Accounts and times</SectionTitle>
          <div className="sheet divide-y">
            {accounts.map(a => (
              <VersionEditor key={a.id} account={a} version={form.versions[a.id]} form={form} brand={brand}
                slots={data.slots[a.id]} change={c => setVersion(a.id, c)} />
            ))}
          </div>
        </section>
      </div>

      <div className="space-y-5 lg:sticky lg:top-22">
        {looking && (
          <section className="sheet space-y-4 p-5 max-md:p-4" aria-label="Preview">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-medium">Preview<span className="font-normal text-muted-foreground">, not exact</span></h2>
              {chosen.length > 1 && chosen.length < 5 && (
                <PillTabs label="Preview for" className="[&>button]:px-2.5" value={looking.id} onValueChange={setShown}
                  tabs={chosen.map(a => ({ id: a.id, label: '', name: a.name, icon: <PlatformMark platform={a.platform} className="text-current" /> }))} />
              )}
            </div>
            {chosen.length > 4 && (
              <Select value={looking.id} onValueChange={setShown}>
                <SelectTrigger aria-label="Preview for" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent position="popper">{chosen.map(a => <SelectItem key={a.id} value={a.id}>{a.name}, {PLATFORM[a.platform]}</SelectItem>)}</SelectContent>
              </Select>
            )}
            <Preview account={looking} text={form.versions[looking.id].own ?? form.text} form={form}
              mark={<Postmark at={at(looking)} zone={brand.timezone} status={form.versions[looking.id].status ?? 'draft'} />} />
          </section>
        )}
        <div className="space-y-3">
          {error && <ErrorNote text={error} />}
          <Button className="w-full" disabled={busy || uploading > 0} onClick={() => void save('approve')}><Check aria-hidden />Approve and schedule</Button>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Button variant="outline" disabled={busy || uploading > 0} onClick={() => void save('submit')}>Send for approval</Button>
            <Button variant="outline" disabled={busy || uploading > 0} onClick={() => void save('draft')}>Save</Button>
          </div>
          <p className="text-sm text-muted-foreground">Any change to an approved post removes its approval.</p>
        </div>
      </div>
    </form>
  )
}

const Tick = ({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) => (
  <label className="flex min-h-9 cursor-pointer items-center gap-3 max-md:min-h-11">
    <Checkbox checked={checked} onCheckedChange={v => onChange(!!v)} />{children}
  </label>
)

function VersionEditor({ account, version: v, form, brand, slots, change }: {
  account: Account; version: Version; form: Form; brand: Brand; slots: string[]; change: (c: Partial<Version>) => void
}) {
  const fixed = LOCKED.includes(v.status as Status)
  const limit = LIMIT[account.platform]
  // Counted like the database does: one emoji is one character.
  const length = [...v.own ?? form.text].length

  return (
    <section className="space-y-3 p-5 max-md:p-4" aria-label={account.name}>
      <div className="flex items-center gap-3">
        <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
          <Checkbox checked={v.on} disabled={fixed} onCheckedChange={on => change({ on: !!on })} />
          <PlatformMark platform={account.platform} />
          <span className="min-w-0 font-medium break-words">{account.name}</span>
        </label>
        {v.on && (
          <p className={cn('text-sm tabular-nums max-sm:hidden', length > limit ? 'font-medium text-stop' : 'text-muted-foreground')}>
            {length.toLocaleString('en')} of {limit.toLocaleString('en')} characters
          </p>
        )}
        {v.status && <StatusBadge status={v.status} />}
      </div>
      {v.error && <Note tone="stop">{v.error}</Note>}
      {v.on && !fixed && (
        <div className="space-y-3 pl-8 max-md:pl-0">
          <div className="flex flex-wrap items-center gap-2">
            <Input className="w-auto min-w-56 max-md:w-full" type="datetime-local" aria-label={`Time for ${account.name} (${brand.timezone})`}
              value={v.at} onChange={e => change({ at: e.target.value })} />
            <Button type="button" variant="outline" size="sm" onClick={() => change({ at: toLocal(new Date(), brand.timezone) })}>Now</Button>
            {slots.slice(0, 3).map(s => {
              const local = toLocal(s, brand.timezone)
              return (
                <Button key={s} type="button" variant="outline" size="sm" aria-pressed={v.at === local} className="font-normal aria-pressed:border-primary aria-pressed:bg-stamp-soft aria-pressed:text-primary"
                  onClick={() => change({ at: local })}>{formatInZone(s, brand.timezone)}</Button>
              )
            })}
          </div>
          {account.platform === 'linkedin' && (
            <p className="text-sm text-muted-foreground">LinkedIn does not allow automatic posting. At this time the post waits on Today, and you press Post now.</p>
          )}
          <Tick checked={v.own !== null} onChange={on => change({ own: on ? form.text : null })}>Use different text for this account</Tick>
          {v.own !== null && (
            <Textarea className="min-h-32" aria-label={`Text for ${account.name}`} value={v.own} onChange={e => change({ own: e.target.value })} />
          )}
        </div>
      )}
    </section>
  )
}

function Preview({ account, text, form, mark }: { account: Account; text: string; form: Form; mark: React.ReactNode }) {
  const picture = form.media.length > 0 && (
    <div tabIndex={form.media.length > 1 ? 0 : undefined} role="group" aria-label="Photos and video" className="flex snap-x gap-1.5 overflow-x-auto">
      {form.media.map(m => <Thumb key={m.id} item={m} playable className={cn('max-h-96 shrink-0 snap-start', form.media.length > 1 ? 'w-4/5' : 'w-full')} />)}
    </div>
  )
  const words = text && <p className="leading-relaxed break-words whitespace-pre-line">{text}</p>
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 border-b pb-3">
        <div className="min-w-0"><p className="font-semibold break-words">{account.name}</p><p className="text-sm text-muted-foreground">{PLATFORM[account.platform]}</p></div>
        {mark}
      </div>
      <div className="space-y-3 lg:max-h-[calc(100dvh-26rem)] lg:min-h-24 lg:overflow-y-auto">
        {account.platform === 'instagram' ? <>{picture}{words}</> : <>{words}{picture}</>}
        {account.platform === 'facebook' && form.link && <p className="text-sm break-all text-primary">{form.link}</p>}
        {!text && !picture && !form.link && <p className="text-muted-foreground">Nothing to show yet</p>}
      </div>
    </div>
  )
}

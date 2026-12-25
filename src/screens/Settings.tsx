import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import { DEFAULT_TIMEZONE } from '../config'
import { run, supabase } from '../lib/supabase'
import { message, useLoad } from '../lib/useLoad'
import { Accounts } from './Accounts'
import { ClaudeConnection } from './Claude'
import { ConnectButton } from './Connect'
import { FaqRules, ReplyLimits } from './Replies'
import { Empty, ErrorNote, Loaded, Page, PolicyLinks, Switch } from '../ui'

export type Brand = {
  id: string
  name: string
  voice_notes: string
  private_reply: string
  timezone: string
  sensitive_mode: boolean
  automation_paused: boolean
}
const TIMEZONES = Intl.supportedValuesOf('timeZone')

export function Settings() {
  const load = useLoad(() => run(supabase.from('brands')
    .select('id, name, voice_notes, private_reply, timezone, sensitive_mode, automation_paused').order('created_at').returns<Brand[]>()))
  const [adding, setAdding] = useState(false)

  return (
    <Page title="Settings">
      <h2 className="text-lg font-semibold">Connect accounts</h2>
      <div className="card space-y-3">
        <p>You sign in on Facebook or LinkedIn itself. Your password never reaches this app.</p>
        {load.data?.length === 0 ? <p className="text-muted">Add a brand below first.</p> : (
          <div className="flex flex-wrap gap-2">
            <ConnectButton provider="meta" label="Connect Facebook and Instagram" main />
            <ConnectButton provider="linkedin" label="Connect LinkedIn" main />
          </div>
        )}
      </div>
      <h2 className="pt-4 text-lg font-semibold">Brands</h2>
      <Loaded load={load}>
        {brands => (
          <>
            {brands.length === 0 && !adding && (
              <Empty title="No brands yet">Add one to hold its voice notes, timezone and accounts.</Empty>
            )}
            {brands.map(b => <BrandCard key={b.id} brand={b} saved={load.reload} />)}
            {adding
              ? <div className="card"><BrandForm done={() => { setAdding(false); void load.reload() }} cancel={() => setAdding(false)} /></div>
              : <button className="btn btn-primary" onClick={() => setAdding(true)}>Add brand</button>}
          </>
        )}
      </Loaded>
      <h2 className="pt-4 text-lg font-semibold">Automatic replies</h2>
      <ReplyLimits />
      <h2 className="pt-4 text-lg font-semibold">Claude</h2>
      <ClaudeConnection />
      <div className="flex flex-wrap gap-2 pt-4">
        <Link className="btn" to="/usage">Usage and backups</Link>
        <button className="btn" onClick={() => void supabase.auth.signOut()}>Sign out</button>
      </div>
      <PolicyLinks />
    </Page>
  )
}

function BrandCard({ brand, saved }: { brand: Brand; saved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function set(change: Partial<Brand>) {
    setBusy(true)
    setError(undefined)
    try {
      await run(supabase.from('brands').update(change).eq('id', brand.id).select('id').single())
      await saved()
    } catch (e) { setError(message(e)) }
    setBusy(false)
  }

  if (editing) {
    return (
      <div className="card">
        <BrandForm brand={brand} done={() => { setEditing(false); void saved() }} cancel={() => setEditing(false)} />
      </div>
    )
  }
  return (
    <section className="card space-y-2" aria-label={brand.name}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold break-words">{brand.name}</h3>
          <p className="text-sm text-muted">{brand.timezone}</p>
        </div>
        <button className="btn" onClick={() => setEditing(true)}>Edit</button>
      </div>
      {brand.voice_notes && <p className="line-clamp-4 break-words whitespace-pre-line">{brand.voice_notes}</p>}
      <Switch label="Pause this brand" hint="Stops its posts and replies" checked={brand.automation_paused}
        disabled={busy} onChange={v => void set({ automation_paused: v })} />
      <Switch label="Sensitive mode" hint="For health topics. Comments about someone's health or care are never answered automatically."
        checked={brand.sensitive_mode} disabled={busy} onChange={v => void set({ sensitive_mode: v })} />
      {error && <ErrorNote text={error} />}
      <Accounts brandId={brand.id} />
      <FaqRules brandId={brand.id} sensitive={brand.sensitive_mode} />
    </section>
  )
}

function BrandForm({ brand, done, cancel }: { brand?: Brand; done: () => void; cancel: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const values = {
      name: String(f.get('name')).trim(),
      voice_notes: String(f.get('voice_notes')).trim(),
      ...(brand && { private_reply: String(f.get('private_reply')).trim() }),
      timezone: String(f.get('timezone')),
    }
    if (!values.name) return setError('Enter a name.')
    setBusy(true)
    setError(undefined)
    try {
      const t = supabase.from('brands')
      await run((brand ? t.update(values).eq('id', brand.id) : t.insert(values)).select('id').single())
      done()
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block space-y-1">
        <span className="font-medium">Name</span>
        <input className="field" name="name" defaultValue={brand?.name} maxLength={120} required />
      </label>
      <label className="block space-y-1">
        <span className="font-medium">Voice notes</span>
        <textarea className="field" name="voice_notes" rows={6} defaultValue={brand?.voice_notes} maxLength={20000} />
        <span className="block text-sm text-muted">Tone, facts Claude may use, and things to avoid.</span>
      </label>
      {brand && (
        <label className="block space-y-1">
          <span className="font-medium">Invitation to write privately</span>
          <textarea className="field" name="private_reply" rows={3} defaultValue={brand.private_reply} maxLength={500} required />
          <span className="block text-sm text-muted">
            The only reply ever suggested for a sensitive comment. Name your official private channel. Do not mention care or being a patient.
          </span>
        </label>
      )}
      <label className="block space-y-1">
        <span className="font-medium">Timezone</span>
        <select className="field" name="timezone" defaultValue={brand?.timezone ?? DEFAULT_TIMEZONE}>
          {[...new Set([brand?.timezone ?? DEFAULT_TIMEZONE, ...TIMEZONES])].map(z => <option key={z}>{z}</option>)}
        </select>
      </label>
      {error && <ErrorNote text={error} />}
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn" onClick={cancel}>Cancel</button>
      </div>
    </form>
  )
}

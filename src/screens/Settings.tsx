import { Plus } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { DEFAULT_TIMEZONE } from '../config'
import { run, supabase } from '../lib/supabase'
import { useAction } from '../lib/useAction'
import { message, useLoad } from '../lib/useLoad'
import { Accounts } from './Accounts'
import { ClaudeConnection } from './Claude'
import { ConnectButton } from './Connect'
import { FaqRules, ReplyLimits } from './Replies'
import { Empty, ErrorNote, Field, Loaded, Page, PolicyLinks, SectionTitle, SwitchRow } from '../ui'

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

const PARTS = [['connect', 'Connect accounts'], ['brands', 'Brands'], ['replies', 'Automatic replies'], ['claude', 'Claude'], ['more', 'Usage and backups']]

export function Settings() {
  const load = useLoad(() => run(supabase.from('brands')
    .select('id, name, voice_notes, private_reply, timezone, sensitive_mode, automation_paused').order('created_at').returns<Brand[]>()))
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState(() => localStorage.getItem('brand') ?? '')

  return (
    <Page title="Settings" width="max-w-[1180px]">
      <div className="grid grid-cols-1 items-start gap-x-10 gap-y-8 lg:grid-cols-[190px_minmax(0,1fr)]">
        <nav aria-label="Settings" className="space-y-0.5 lg:sticky lg:top-22 max-lg:hidden">
          {PARTS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="flex min-h-9 items-center rounded-lg px-3 text-muted-foreground transition-colors hover:bg-accent hover:text-ink">{label}</a>
          ))}
        </nav>
        <div className="space-y-10">
          <Part id="connect" title="Connect accounts">
            <div className="sheet flex flex-wrap items-center gap-x-6 gap-y-3 p-5 max-md:p-4">
              <p className="min-w-60 flex-1 text-pretty">You sign in on Facebook, LinkedIn or Google itself. Your password never reaches this app.</p>
              {load.data?.length === 0 ? <p className="text-muted-foreground">Add a brand below first.</p> : (
                <div className="flex flex-wrap gap-2">
                  <ConnectButton provider="meta" label="Connect Facebook and Instagram" main />
                  <ConnectButton provider="linkedin" label="Connect LinkedIn" main />
                  <ConnectButton provider="youtube" label="Connect YouTube" main />
                </div>
              )}
              {/* YouTube asks every app that uses its API to show these two. */}
              <p className="basis-full text-sm text-muted-foreground">
                YouTube is connected through YouTube API Services. By connecting it, you accept the{' '}
                <a className="underline underline-offset-4" href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube Terms of Service</a> and the{' '}
                <a className="underline underline-offset-4" href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google Privacy Policy</a>.
              </p>
            </div>
          </Part>
          <Part id="brands" title="Brands" side={!adding && <Button variant="outline" onClick={() => setAdding(true)}><Plus aria-hidden />Add brand</Button>}>
            {adding && (
              <div className="sheet p-5 max-md:p-4"><BrandForm done={() => { setAdding(false); void load.reload() }} cancel={() => setAdding(false)} /></div>
            )}
            <Loaded load={load}>
              {brands => {
                const brand = brands.find(b => b.id === open) ?? brands[0]
                if (!brand) return !adding && <Empty title="No brands yet">Add one to hold its voice notes, timezone and accounts.</Empty>
                return (
                  <>
                    {brands.length > 1 && (
                      <div className="flex flex-wrap gap-2" role="group" aria-label="Brand">
                        {brands.map(b => (
                          <Button key={b.id} variant="outline" aria-pressed={b.id === brand.id} onClick={() => setOpen(b.id)}
                            className="aria-pressed:border-primary aria-pressed:bg-stamp-soft aria-pressed:text-primary">{b.name}</Button>
                        ))}
                      </div>
                    )}
                    <BrandCard key={brand.id} brand={brand} saved={load.reload} />
                  </>
                )
              }}
            </Loaded>
          </Part>
          <Part id="replies" title="Automatic replies"><ReplyLimits /></Part>
          <Part id="claude" title="Claude"><ClaudeConnection /></Part>
          <Part id="more" title="Usage and backups">
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline"><Link to="/usage">See usage and backups</Link></Button>
              <Button variant="outline" className="md:hidden" onClick={() => void supabase.auth.signOut()}>Sign out</Button>
            </div>
            <PolicyLinks />
          </Part>
        </div>
      </div>
    </Page>
  )
}

const Part = ({ id, title, side, children }: { id: string; title: string; side?: ReactNode; children: ReactNode }) => (
  <section className="space-y-3">
    <div className="flex min-h-10 items-center justify-between gap-3"><SectionTitle id={id}>{title}</SectionTitle>{side}</div>
    {children}
  </section>
)

function BrandCard({ brand, saved }: { brand: Brand; saved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const { busy, error, act } = useAction()
  const set = (change: Partial<Brand>) => act(async () => {
    await run(supabase.from('brands').update(change).eq('id', brand.id).select('id').single())
    await saved()
  })

  return (
    <section className="sheet divide-y [&>div]:p-5 max-md:[&>div]:p-4" aria-label={brand.name}>
      {editing ? (
        <div><BrandForm brand={brand} done={() => { setEditing(false); void saved() }} cancel={() => setEditing(false)} /></div>
      ) : (
        <div className="grid gap-x-10 gap-y-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-xl font-semibold break-words">{brand.name}</h3>
                <p className="text-sm text-muted-foreground">{brand.timezone}</p>
              </div>
              <Button variant="outline" onClick={() => setEditing(true)}>Edit</Button>
            </div>
            {brand.voice_notes
              ? <p className="line-clamp-6 max-w-[68ch] break-words whitespace-pre-line">{brand.voice_notes}</p>
              : <p className="text-pretty text-muted-foreground">No voice notes yet. Write how this brand sounds, and which facts Claude may use.</p>}
          </div>
          <div className="space-y-2">
            <SwitchRow label="Pause this brand" hint="Stops its posts and replies" checked={brand.automation_paused}
              disabled={busy} onChange={v => void set({ automation_paused: v })} />
            <SwitchRow label="Sensitive mode" hint="For health topics. Comments about someone's health or care are never answered automatically."
              checked={brand.sensitive_mode} disabled={busy} onChange={v => void set({ sensitive_mode: v })} />
            {error && <ErrorNote text={error} />}
          </div>
        </div>
      )}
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
    <form onSubmit={submit} className="max-w-3xl space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Name"><Input name="name" defaultValue={brand?.name} maxLength={120} required /></Field>
        <Field label="Timezone">
          <NativeSelect name="timezone" defaultValue={brand?.timezone ?? DEFAULT_TIMEZONE}>
            {[...new Set([brand?.timezone ?? DEFAULT_TIMEZONE, ...TIMEZONES])].map(z => <option key={z}>{z}</option>)}
          </NativeSelect>
        </Field>
      </div>
      <Field label="Voice notes" hint="Tone, facts Claude may use, and things to avoid.">
        <Textarea className="min-h-40" name="voice_notes" defaultValue={brand?.voice_notes} maxLength={20000} />
      </Field>
      {brand && (
        <Field label="Invitation to write privately"
          hint="The only reply ever suggested for a sensitive comment. Name your official private channel. Do not mention care or being a patient.">
          <Textarea name="private_reply" defaultValue={brand.private_reply} maxLength={500} required />
        </Field>
      )}
      {error && <ErrorNote text={error} />}
      <div className="flex gap-2">
        <Button disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        <Button type="button" variant="ghost" onClick={cancel}>Cancel</Button>
      </div>
    </form>
  )
}

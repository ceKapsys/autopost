import { type FormEvent, useState } from 'react'
import { run, supabase } from '../lib/supabase'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Empty, ErrorNote, Loaded, Switch } from '../ui'

type Rule = { id: string; keywords: string[]; reply_text: string; language: string; auto_send: boolean; active: boolean }
const LANGUAGES = { bn: 'Bangla', banglish: 'Banglish', en: 'English' }

export function FaqRules({ brandId, sensitive }: { brandId: string; sensitive: boolean }) {
  const load = useLoad(() => run(supabase.from('faq_rules').select('id, keywords, reply_text, language, auto_send, active')
    .eq('brand_id', brandId).order('created_at').returns<Rule[]>()))
  const [editing, setEditing] = useState<string>() // a rule's id, or 'new'
  const done = async () => { await load.reload(); setEditing(undefined) }

  return (
    <div className="space-y-3 border-t border-line pt-3">
      <h4 className="font-semibold">FAQ rules</h4>
      <Loaded load={load}>
        {rules => (
          <>
            {!rules.length && editing !== 'new' && <Empty title="No rules yet">A rule suggests a fixed answer when a comment contains one of its keywords.</Empty>}
            {rules.map(r => editing === r.id
              ? <RuleForm key={r.id} brandId={brandId} rule={r} sensitive={sensitive} done={done} cancel={() => setEditing(undefined)} />
              : (
                <section key={r.id} className={`space-y-1 rounded-lg bg-page p-3 ${r.active ? '' : 'opacity-60'}`} aria-label={r.keywords[0]}>
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 pt-2 font-medium break-words">{r.keywords.join(', ')}</p>
                    <button className="btn" onClick={() => setEditing(r.id)}>Edit</button>
                  </div>
                  <p className="break-words whitespace-pre-line">{r.reply_text}</p>
                  <p className={`text-sm ${r.active && r.auto_send ? 'font-medium text-wait' : 'text-muted'}`}>
                    {!r.active ? 'Off' : r.auto_send ? 'Sends without asking you' : 'Waits for your approval'}
                  </p>
                </section>
              ))}
            {editing === 'new'
              ? <RuleForm brandId={brandId} sensitive={sensitive} done={done} cancel={() => setEditing(undefined)} />
              : <button className="btn" onClick={() => setEditing('new')}>Add rule</button>}
          </>
        )}
      </Loaded>
    </div>
  )
}

function RuleForm({ brandId, rule, sensitive, done, cancel }: {
  brandId: string; rule?: Rule; sensitive: boolean; done: () => Promise<void>; cancel: () => void
}) {
  const [auto, setAuto] = useState(rule?.auto_send ?? false)
  const [active, setActive] = useState(rule?.active ?? true)
  const { busy, error, act } = useAction()
  const table = supabase.from('faq_rules')

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const values = {
      keywords: String(f.get('keywords')).split(/[,\n]/).map(k => k.trim()).filter(Boolean),
      reply_text: String(f.get('reply_text')).trim(), language: String(f.get('language')), auto_send: auto, active,
    }
    void act(async () => {
      if (!values.keywords.length) throw new Error('Add at least one keyword.')
      if (!values.reply_text) throw new Error('Write the reply.')
      await run((rule ? table.update(values).eq('id', rule.id) : table.insert({ ...values, brand_id: brandId })).select('id').single())
      await done()
    })
  }
  const remove = () => {
    if (confirm('Delete this rule?')) void act(async () => { await run(table.delete().eq('id', rule!.id).select('id')); await done() })
  }

  return (
    <form className="space-y-3 rounded-lg bg-page p-3" onSubmit={submit}>
      <label className="block space-y-1">
        <span className="font-medium">Keywords</span>
        <textarea className="field" name="keywords" rows={2} defaultValue={rule?.keywords.join(', ')} placeholder="দাম, dam, price" required />
        <span className="block text-sm text-muted">Separate with commas. Add the Bangla, Banglish and English spellings people use. End an English word with * to match its endings.</span>
      </label>
      <label className="block space-y-1">
        <span className="font-medium">Reply</span>
        <textarea className="field" name="reply_text" rows={3} defaultValue={rule?.reply_text} maxLength={2000} required />
      </label>
      <label className="block space-y-1">
        <span className="font-medium">Reply language</span>
        <select className="field" name="language" defaultValue={rule?.language ?? 'bn'}>
          {Object.entries(LANGUAGES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>
      <Switch label="Send without asking me" checked={auto} onChange={setAuto}
        hint={sensitive
          ? 'Sensitive mode is on, so this only happens when every word in the comment is known to be harmless.'
          : 'Never for complaints, spam or comments older than a day.'} />
      <Switch label="Rule is on" checked={active} onChange={setActive} />
      {error && <ErrorNote text={error} />}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy}>Save rule</button>
        <button type="button" className="btn" onClick={cancel}>Cancel</button>
        {rule && <button type="button" className="btn btn-stop" disabled={busy} onClick={remove}>Delete</button>}
      </div>
    </form>
  )
}

type Limits = { auto_reply_hourly_limit: number; auto_reply_per_person_per_post: number }

export function ReplyLimits() {
  const load = useLoad(() => run(supabase.from('app_settings')
    .select('auto_reply_hourly_limit, auto_reply_per_person_per_post').single<Limits>()))
  const { busy, error, act } = useAction()
  const [saved, setSaved] = useState(false)
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setSaved(false)
    void act(async () => {
      await run(supabase.from('app_settings').update({
        auto_reply_hourly_limit: Number(f.get('hourly')), auto_reply_per_person_per_post: Number(f.get('person')),
      }).eq('id', true).select().single())
      setSaved(true)
    })
  }
  return (
    <Loaded load={load}>
      {l => (
        <form className="card space-y-3" onSubmit={submit}>
          <label className="block space-y-1">
            <span className="font-medium">Most per account in one hour</span>
            <input className="field" type="number" name="hourly" min={0} max={200} defaultValue={l.auto_reply_hourly_limit} required />
          </label>
          <label className="block space-y-1">
            <span className="font-medium">Most for one person on one post</span>
            <input className="field" type="number" name="person" min={0} max={10} defaultValue={l.auto_reply_per_person_per_post} required />
          </label>
          <p className="text-sm text-muted">Anything over a limit waits for your approval.</p>
          <div className="flex items-center gap-3">
            <button className="btn" disabled={busy}>Save limits</button>
            {saved && <span role="status" className="text-brand">Saved</span>}
          </div>
          {error && <ErrorNote text={error} />}
        </form>
      )}
    </Loaded>
  )
}

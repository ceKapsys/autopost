import { cn } from 'cn'
import { Plus } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { run, supabase } from '../lib/supabase'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Confirm, Empty, ErrorNote, Field, Loaded, say, SwitchRow } from '../ui'

type Rule = { id: string; keywords: string[]; reply_text: string; language: string; auto_send: boolean; active: boolean }
const LANGUAGES = { bn: 'Bangla', banglish: 'Banglish', en: 'English' }

export function FaqRules({ brandId, sensitive }: { brandId: string; sensitive: boolean }) {
  const load = useLoad(() => run(supabase.from('faq_rules').select('id, keywords, reply_text, language, auto_send, active')
    .eq('brand_id', brandId).order('created_at').returns<Rule[]>()))
  const [editing, setEditing] = useState<string>() // a rule's id, or 'new'
  const done = async () => { await load.reload(); setEditing(undefined) }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-base font-semibold">FAQ rules</h4>
        {editing !== 'new' && <Button variant="outline" size="sm" onClick={() => setEditing('new')}><Plus aria-hidden />Add rule</Button>}
      </div>
      <Loaded load={load}>
        {rules => (
          <>
            {editing === 'new' && <RuleForm brandId={brandId} sensitive={sensitive} done={done} cancel={() => setEditing(undefined)} />}
            {!rules.length && editing !== 'new' && <Empty title="No rules yet">A rule suggests a fixed answer when a comment contains one of its keywords.</Empty>}
            {rules.length > 0 && (
              <div className="divide-y rounded-xl border">
                {rules.map(r => editing === r.id
                  ? <RuleForm key={r.id} brandId={brandId} rule={r} sensitive={sensitive} done={done} cancel={() => setEditing(undefined)} />
                  : (
                    <section key={r.id} aria-label={r.keywords[0]}
                      className="grid items-start gap-x-6 gap-y-1 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
                      <div>
                        <p className={cn('font-medium break-words', !r.active && 'text-muted-foreground')}>{r.keywords.join(', ')}</p>
                        <p className={cn('text-sm', r.active && r.auto_send ? 'font-medium text-wait' : 'text-muted-foreground')}>
                          {!r.active ? 'Off' : r.auto_send ? 'Sends without asking you' : 'Waits for your approval'}
                        </p>
                      </div>
                      <p className={cn('break-words whitespace-pre-line', !r.active && 'text-muted-foreground')}>{r.reply_text}</p>
                      <Button variant="ghost" size="sm" className="max-md:justify-self-start max-md:-ml-3" onClick={() => setEditing(r.id)}>Edit</Button>
                    </section>
                  ))}
              </div>
            )}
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
  const remove = () => void act(async () => { await run(table.delete().eq('id', rule!.id).select('id')); await done() })

  return (
    <form className={cn('space-y-4 bg-muted p-4', !rule && 'rounded-xl')} onSubmit={submit}>
      <Field label="Keywords" hint="Separate with commas. Add the Bangla, Banglish and English spellings people use. End an English word with * to match its endings.">
        <Textarea name="keywords" defaultValue={rule?.keywords.join(', ')} placeholder="দাম, dam, price" required />
      </Field>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_180px]">
        <Field label="Reply"><Textarea name="reply_text" defaultValue={rule?.reply_text} maxLength={2000} required /></Field>
        <Field label="Reply language">
          <NativeSelect name="language" defaultValue={rule?.language ?? 'bn'}>
            {Object.entries(LANGUAGES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </NativeSelect>
        </Field>
      </div>
      <SwitchRow label="Send without asking me" checked={auto} onChange={setAuto}
        hint={sensitive
          ? 'Sensitive mode is on, so this only happens when every word in the comment is known to be harmless.'
          : 'Never for complaints, spam or comments older than a day.'} />
      <SwitchRow label="Rule is on" checked={active} onChange={setActive} />
      {error && <ErrorNote text={error} />}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy}>Save rule</Button>
        <Button type="button" variant="ghost" onClick={cancel}>Cancel</Button>
        {rule && (
          <Confirm title="Delete this rule?" action="Delete rule" stop onConfirm={remove}
            trigger={<Button type="button" variant="stop" className="ml-auto" disabled={busy}>Delete</Button>} />
        )}
      </div>
    </form>
  )
}

type Limits = { auto_reply_hourly_limit: number; auto_reply_per_person_per_post: number }

export function ReplyLimits() {
  const load = useLoad(() => run(supabase.from('app_settings')
    .select('auto_reply_hourly_limit, auto_reply_per_person_per_post').single<Limits>()))
  const { busy, error, act } = useAction()
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void act(async () => {
      await run(supabase.from('app_settings').update({
        auto_reply_hourly_limit: Number(f.get('hourly')), auto_reply_per_person_per_post: Number(f.get('person')),
      }).eq('id', true).select().single())
      say('Limits saved')
    })
  }
  return (
    <Loaded load={load}>
      {l => (
        <form className="sheet space-y-4 p-5 max-md:p-4" onSubmit={submit}>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Most per account in one hour">
              <Input type="number" name="hourly" min={0} max={200} defaultValue={l.auto_reply_hourly_limit} required />
            </Field>
            <Field label="Most for one person on one post">
              <Input type="number" name="person" min={0} max={10} defaultValue={l.auto_reply_per_person_per_post} required />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button variant="outline" disabled={busy}>Save limits</Button>
            <p className="text-sm text-muted-foreground">Anything over a limit waits for your approval.</p>
          </div>
          {error && <ErrorNote text={error} />}
        </form>
      )}
    </Loaded>
  )
}

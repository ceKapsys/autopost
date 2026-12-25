import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { DEFAULT_TIMEZONE } from '../config'
import { connectorUrl, run, supabase } from '../lib/supabase'
import { formatInZone } from '../lib/time'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { ErrorNote, Field, Loaded, SwitchRow } from '../ui'

export function ClaudeConnection() {
  const load = useLoad(async () => {
    const result = await supabase.auth.oauth.listGrants()
    return result.error?.status === 404 ? 'off' as const : run(Promise.resolve(result))
  })
  const approval = useLoad(() => run(supabase.rpc('claude_approval')) as Promise<boolean>)
  const { busy, error, act } = useAction()
  const [copied, setCopied] = useState(false)

  return (
    <div className="sheet divide-y [&>div]:space-y-3 [&>div]:p-5 max-md:[&>div]:p-4">
      <div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Connector address" className="min-w-64 flex-1"><Input readOnly value={connectorUrl} onFocus={e => e.currentTarget.select()} /></Field>
          <Button variant="outline" onClick={() => act(async () => { await navigator.clipboard.writeText(connectorUrl); setCopied(true) })}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? 'Copied' : 'Copy address'}
          </Button>
        </div>
        <Loaded load={load} lines={1}>
          {grants => grants === 'off'
            ? <p className="text-muted-foreground">Claude's sign-in is not turned on in Supabase yet. The steps are in docs/DUET_SETUP.md.</p>
            : grants.length === 0
              ? <p className="text-muted-foreground">Not connected. The steps are in docs/DUET_SETUP.md.</p>
              : grants.map(g => (
                <div key={g.client.id} className="flex flex-wrap items-center justify-between gap-3">
                  <p>
                    <span className="block font-medium">{g.client.name} is connected</span>
                    <span className="block text-sm text-muted-foreground">Since {formatInZone(g.granted_at, DEFAULT_TIMEZONE)}. It can save drafts and hold posts.</span>
                  </p>
                  <Button variant="stop" disabled={busy} onClick={() => act(async () => {
                    await run(supabase.auth.oauth.revokeGrant({ clientId: g.client.id }))
                    await load.reload()
                  })}>Disconnect {g.client.name}</Button>
                </div>
              ))}
        </Loaded>
      </div>
      <div>
        <Loaded load={approval} lines={1}>
          {on => (
            <SwitchRow label="Let me approve posts in a Claude chat" checked={on} disabled={busy}
              hint="Claude then shows you a form with the whole post, and approves only if you say so there. Holding a post always works. Replies are approved here only."
              onChange={v => void act(async () => { await run(supabase.rpc('claude_approval', { p_on: v })); await approval.reload() })} />
          )}
        </Loaded>
        {error && <ErrorNote text={error} />}
      </div>
    </div>
  )
}

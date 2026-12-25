import { useState } from 'react'
import { DEFAULT_TIMEZONE } from '../config'
import { connectorUrl, run, supabase } from '../lib/supabase'
import { formatInZone } from '../lib/time'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { ErrorNote, Loaded, Switch } from '../ui'

export function ClaudeConnection() {
  const load = useLoad(async () => {
    const result = await supabase.auth.oauth.listGrants()
    return result.error?.status === 404 ? 'off' as const : run(Promise.resolve(result))
  })
  const approval = useLoad(() => run(supabase.rpc('claude_approval')) as Promise<boolean>)
  const { busy, error, act } = useAction()
  const [copied, setCopied] = useState(false)

  return (
    <div className="card space-y-3">
      <label className="block space-y-1">
        <span className="font-medium">Connector address</span>
        <input className="field" readOnly value={connectorUrl} onFocus={e => e.currentTarget.select()} />
      </label>
      <button className="btn" onClick={() => act(async () => { await navigator.clipboard.writeText(connectorUrl); setCopied(true) })}>
        {copied ? 'Copied' : 'Copy address'}
      </button>
      <Loaded load={load}>
        {grants => grants === 'off'
          ? <p className="text-muted">Claude's sign-in is not turned on in Supabase yet. The steps are in docs/DUET_SETUP.md.</p>
          : grants.length === 0
            ? <p className="text-muted">Not connected. The steps are in docs/DUET_SETUP.md.</p>
            : grants.map(g => (
              <div key={g.client.id} className="flex flex-wrap items-center justify-between gap-2">
                <p>
                  <span className="block font-medium">{g.client.name} is connected</span>
                  <span className="block text-sm text-muted">Since {formatInZone(g.granted_at, DEFAULT_TIMEZONE)}. It can save drafts and hold posts.</span>
                </p>
                <button className="btn btn-stop" disabled={busy} onClick={() => act(async () => {
                  await run(supabase.auth.oauth.revokeGrant({ clientId: g.client.id }))
                  await load.reload()
                })}>Disconnect {g.client.name}</button>
              </div>
            ))}
      </Loaded>
      <Loaded load={approval}>
        {on => (
          <Switch label="Let me approve posts in a Claude chat" checked={on} disabled={busy}
            hint="Claude then shows you a form with the whole post, and approves only if you say so there. Holding a post always works. Replies are approved here only."
            onChange={v => void act(async () => { await run(supabase.rpc('claude_approval', { p_on: v })); await approval.reload() })} />
        )}
      </Loaded>
      {error && <ErrorNote text={error} />}
    </div>
  )
}

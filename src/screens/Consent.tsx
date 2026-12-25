import { useRef } from 'react'
import { useSearchParams } from 'react-router'
import { APP_NAME } from '../config'
import { go, run, supabase } from '../lib/supabase'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Empty, ErrorNote, Loaded, Page } from '../ui'

const ask = (id: string) => run(supabase.auth.oauth.getAuthorizationDetails(id))

/** Supabase sends the owner here when Claude asks to connect. */
export function Consent() {
  const id = useSearchParams()[0].get('authorization_id')
  // Asking uses up a request that was allowed before, so ask once, even when React loads twice in development.
  const asked = useRef<ReturnType<typeof ask>>(null)
  const load = useLoad(async () => {
    if (!id) return null
    asked.current ??= ask(id)
    const details = await asked.current.catch(e => { asked.current = null; throw e })
    if (!('authorization_id' in details)) go(details.redirect_url) // allowed before
    return details
  })
  const { busy, error, act } = useAction()

  return (
    <Page title="Connect Claude">
      <Loaded load={load}>
        {d => {
          if (!d) return <Empty title="Nothing to approve">Start from the connector page in Claude.</Empty>
          if (!('authorization_id' in d)) return <p role="status">Going back to Claude…</p>
          const host = new URL(d.redirect_uri).host
          return (
            <div className="card space-y-4">
              <p><strong>{d.client.name}</strong> wants to use {APP_NAME} as {d.user.email}. You will go back to <strong>{host}</strong>.</p>
              {host !== 'claude.ai' && (
                <p role="alert" className="rounded-xl bg-stop-soft p-3 text-stop">
                  This is not Claude's address. Refuse, unless you set this up yourself.
                </p>
              )}
              <div>
                <p className="font-medium">It can</p>
                <ul className="list-disc pl-5">
                  <li>read your brands, voice notes, calendar, results and comments</li>
                  <li>save post drafts and suggested replies, add photos and videos, and flag comments</li>
                  <li>hold a post, so that it waits for you again</li>
                </ul>
              </div>
              <div>
                <p className="font-medium">It cannot</p>
                <ul className="list-disc pl-5">
                  <li>publish or send anything</li>
                  <li>approve anything alone: you can allow approving posts in a chat under Settings, and then confirm each one in a form</li>
                  <li>change settings, FAQ rules or the pause switch</li>
                </ul>
              </div>
              {error && <ErrorNote text={error} />}
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-primary" disabled={busy}
                  onClick={() => act(() => run(supabase.auth.oauth.approveAuthorization(d.authorization_id)))}>Allow</button>
                <button className="btn" disabled={busy}
                  onClick={() => act(() => run(supabase.auth.oauth.denyAuthorization(d.authorization_id)))}>Refuse</button>
              </div>
            </div>
          )
        }}
      </Loaded>
    </Page>
  )
}

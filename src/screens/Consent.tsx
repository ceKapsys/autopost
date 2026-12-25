import { Check, X } from 'lucide-react'
import { useRef } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { APP_NAME } from '../config'
import { go, run, supabase } from '../lib/supabase'
import { useAction } from '../lib/useAction'
import { useLoad } from '../lib/useLoad'
import { Empty, ErrorNote, Loaded, Note, Page } from '../ui'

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
    <Page title="Connect Claude" width="max-w-3xl">
      <Loaded load={load}>
        {d => {
          if (!d) return <Empty title="Nothing to approve">Start from the connector page in Claude.</Empty>
          if (!('authorization_id' in d)) return <p role="status">Going back to Claude…</p>
          const host = new URL(d.redirect_uri).host
          return (
            <div className="sheet space-y-5 p-6 max-md:p-4">
              <p className="text-lg text-pretty"><strong>{d.client.name}</strong> wants to use {APP_NAME} as {d.user.email}. You will go back to <strong>{host}</strong>.</p>
              {host !== 'claude.ai' && (
                <Note tone="stop" role="alert">
                  This is not Claude's address. Refuse, unless you set this up yourself.
                </Note>
              )}
              <div className="grid gap-6 md:grid-cols-2">
                <div>
                  <p className="flex items-center gap-2 font-medium"><Check className="size-4 text-primary" aria-hidden />It can</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-pretty">
                    <li>read your brands, voice notes, calendar, results and comments</li>
                    <li>save post drafts and suggested replies, add photos and videos, and flag comments</li>
                    <li>hold a post, so that it waits for you again</li>
                  </ul>
                </div>
                <div>
                  <p className="flex items-center gap-2 font-medium"><X className="size-4 text-stop" aria-hidden />It cannot</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5 text-pretty">
                    <li>publish or send anything</li>
                    <li>approve anything alone: you can allow approving posts in a chat under Settings, and then confirm each one in a form</li>
                    <li>change settings, FAQ rules or the pause switch</li>
                  </ul>
                </div>
              </div>
              {error && <ErrorNote text={error} />}
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy}
                  onClick={() => act(() => run(supabase.auth.oauth.approveAuthorization(d.authorization_id)))}>Allow</Button>
                <Button variant="outline" disabled={busy}
                  onClick={() => act(() => run(supabase.auth.oauth.denyAuthorization(d.authorization_id)))}>Refuse</Button>
              </div>
            </div>
          )
        }}
      </Loaded>
    </Page>
  )
}

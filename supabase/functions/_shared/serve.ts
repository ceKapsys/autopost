import type { AppKeys } from './accounts.ts'
import { type Backend, supabaseBackend } from './backend.ts'

// deno-lint-ignore no-explicit-any
declare const Deno: any, EdgeRuntime: any

const secret = (name: string): string | undefined => Deno.env.get(name)?.trim() || undefined
export const appKeys = (): AppKeys => ({ meta: secret('META_APP_SECRET'), google: { id: secret('GOOGLE_CLIENT_ID'), secret: secret('GOOGLE_CLIENT_SECRET') } })

/** A function only the database timer can start. It answers at once and works in the background. */
export function serveWorker(work: (db: Backend) => Promise<unknown>) {
  const db = supabaseBackend(
    Deno.env.get('SUPABASE_URL'),
    JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')).default,
  )
  Deno.serve(async (req: Request) => {
    const secret = req.headers.get('x-worker-secret')
    if (req.method !== 'POST' || !secret || !await db.rpc<boolean>('check_worker_secret', { p_secret: secret })) {
      return new Response('Not allowed', { status: 401 })
    }
    EdgeRuntime.waitUntil(
      work(db)
        .then(done => console.log(JSON.stringify(done)))
        .catch((e: Error) => console.error('Worker stopped:', e.message)),
    )
    return new Response(null, { status: 202 })
  })
}

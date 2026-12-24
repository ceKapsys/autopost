import { supabaseBackend } from '../_shared/backend.ts'
import { mockPlatform } from '../_shared/mock.ts'
import { PlatformError } from '../_shared/platform.ts'
import { runWorker } from '../_shared/worker.ts'

// deno-lint-ignore no-explicit-any
declare const Deno: any, EdgeRuntime: any

const db = supabaseBackend(
  Deno.env.get('SUPABASE_URL'),
  JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')).default,
)
const mock = mockPlatform(db)

Deno.serve(async (req: Request) => {
  const secret = req.headers.get('x-worker-secret')
  if (req.method !== 'POST' || !secret || !await db.rpc<boolean>('check_worker_secret', { p_secret: secret })) {
    return new Response('Not allowed', { status: 401 })
  }
  // Answer at once and carry on in the background: the timer does not wait.
  EdgeRuntime.waitUntil(
    runWorker(db, job => {
      if (job.is_test) return mock
      throw new PlatformError('permanent', 'Publishing to real accounts arrives in Phase 3.')
    })
      .then(done => console.log(JSON.stringify(done)))
      .catch((e: Error) => console.error('Worker stopped:', e.message)),
  )
  return new Response(null, { status: 202 })
})

import { supabaseRpc } from '../_shared/rpc.ts'
import { mcpEndpoint } from './endpoint.ts'

// deno-lint-ignore no-explicit-any
declare const Deno: any

const url: string = Deno.env.get('SUPABASE_URL')
const key: string = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')).default

Deno.serve(mcpEndpoint(supabaseRpc(url, key), req =>
  // Hosted, this is the project's public address. The local stack only knows its own inner name.
  url.startsWith('https:') ? url
    : `http://${req.headers.get('x-forwarded-host')}:${req.headers.get('x-forwarded-port')}`))

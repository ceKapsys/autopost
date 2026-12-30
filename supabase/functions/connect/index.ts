import { supabaseBackend } from '../_shared/backend.ts'
import { supabaseRpc } from '../_shared/rpc.ts'
import { connectEndpoint } from './connect.ts'

// deno-lint-ignore no-explicit-any
declare const Deno: any

const url: string = Deno.env.get('SUPABASE_URL')
const key = (name: string): string => JSON.parse(Deno.env.get(name)).default
const server = supabaseBackend(url, key('SUPABASE_SECRET_KEYS'))

Deno.serve(connectEndpoint({
  asUser: supabaseRpc(url, key('SUPABASE_PUBLISHABLE_KEYS')),
  asServer: (fn, args) => server.rpc(fn, args),
  secrets: Object.fromEntries(['META_APP_ID', 'META_APP_SECRET', 'META_CONFIG_ID', 'LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET',
    'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'].map(n => [n, Deno.env.get(n)?.trim() || undefined])),
}))

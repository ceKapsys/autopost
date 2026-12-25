import { supabaseRpc } from '../_shared/rpc.ts'
import { loadCodecs } from './codecs.ts'
import { makeDesk } from './desk.ts'
import { mcpEndpoint } from './endpoint.ts'
import { supabaseFiles } from './files.ts'

// deno-lint-ignore no-explicit-any
declare const Deno: any

const url: string = Deno.env.get('SUPABASE_URL')
const key: string = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')).default
const filesFor = supabaseFiles(url, key)

const codecs = loadCodecs(path => {
  const [name, ...file] = path.split('/')
  return Deno.readFile(new URL(file.join('/'), import.meta.resolve(`@jsquash/${name}/decode.js`)))
})

Deno.serve(mcpEndpoint(supabaseRpc(url, key), req =>
  // Hosted, this is the project's public address. The local stack only knows its own inner name.
  url.startsWith('https:') ? url
    : `http://${req.headers.get('x-forwarded-host')}:${req.headers.get('x-forwarded-port')}`,
(token, rpc, site) => makeDesk(rpc, filesFor(token), site, async () => codecs)))

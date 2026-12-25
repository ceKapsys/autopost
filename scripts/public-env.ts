type Env = Record<string, string | undefined>

// The names Supabase's Vercel integration uses. It also adds passwords and secret keys: never list those here,
// because whatever this returns ends up in the browser.
const URLS = ['VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL']
const KEYS = ['VITE_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_PUBLISHABLE_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY'] // "anon" is the older name for the same public key

const isSecret = (value: string) =>
  value.startsWith('sb_secret_') ||
  (value.startsWith('eyJ') && !Buffer.from(value.split('.')[1] ?? '', 'base64url').toString().includes('"anon"'))

/** The two values the browser may have. Refuses to continue when anything meant for the browser is a secret. */
export function publicEnv(env: Env) {
  const first = (names: string[]) => names.map(n => env[n]?.trim()).find(Boolean) ?? ''
  const result = { VITE_SUPABASE_URL: first(URLS).replace(/\/+$/, ''), VITE_SUPABASE_PUBLISHABLE_KEY: first(KEYS) }
  const exposed = Object.keys(env).filter(n => n.startsWith('VITE_')).map(n => env[n] ?? '')
  if ([...exposed, ...Object.values(result)].some(isSecret)) {
    throw new Error('A value meant for the browser holds a secret key. Use the publishable key (sb_publishable_...) instead.')
  }
  return result
}

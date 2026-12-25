// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { build } from 'vite'

const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ iss: 'supabase', role })).toString('base64url')}.c2ln`
// Everything Supabase's Vercel integration adds to a project.
const INTEGRATION = {
  SUPABASE_URL: 'https://abc.supabase.co', NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_ok', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_ok',
}
const SECRETS = {
  SUPABASE_SECRET_KEY: 'sb_secret_LEAK1', SUPABASE_SERVICE_ROLE_KEY: jwt('service_role'), SUPABASE_JWT_SECRET: 'LEAK2',
  POSTGRES_PASSWORD: 'LEAK3', POSTGRES_URL: 'postgres://postgres:LEAK3@db', SUPABASE_PROJECT_REF: 'LEAK4',
}
const set = (env: Record<string, string>) => { for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v) }
const site = async () => {
  const r = await build({ logLevel: 'silent', build: { write: false } }) as { output: { code?: string; source?: unknown }[] }
  return r.output.map(f => f.code ?? String(f.source)).join('\n')
}

beforeEach(() => set({ VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '', VITE_LEGAL_NAME: '', VITE_LEGAL_EMAIL: '' })) // whatever .env.local says
afterEach(() => vi.unstubAllEnvs())

it('connects with what the Vercel integration sets, and publishes none of its secrets', async () => {
  set({ ...INTEGRATION, ...SECRETS })
  const code = await site()
  expect(code).toContain('https://abc.supabase.co')
  expect(code).toContain('sb_publishable_ok')
  expect(code).not.toMatch(/LEAK\d/)
  expect(code).not.toContain(SECRETS.SUPABASE_SERVICE_ROLE_KEY)
})

it('prefers values set by hand, and accepts the older public key', async () => {
  set({ ...INTEGRATION, VITE_SUPABASE_URL: 'https://mine.supabase.co/', VITE_SUPABASE_PUBLISHABLE_KEY: jwt('anon') })
  const code = await site()
  expect(code).toMatch(/https:\/\/mine\.supabase\.co(?!\/)/)
  expect(code).toContain(jwt('anon'))
  expect(code).not.toContain('abc.supabase.co')
})

it('refuses to build with a secret key in a public place', async () => {
  const PLACES: Record<string, string>[] = [
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_x' }, { VITE_ANYTHING: 'sb_secret_x' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: jwt('service_role') }, { SUPABASE_PUBLISHABLE_KEY: 'sb_secret_x' },
  ]
  for (const env of PLACES) {
    set(env)
    await expect(site(), Object.keys(env)[0]).rejects.toThrow(/holds a secret key/)
    set(Object.fromEntries(Object.keys(env).map(k => [k, ''])))
  }
})

describe('the public pages', () => {
  const page = async (name: string) => {
    const r = await build({ logLevel: 'silent', build: { write: false } }) as { output: { fileName: string; source?: unknown }[] }
    return String(r.output.find(f => f.fileName === name)!.source)
  }

  it.each([['privacy.html', 'Privacy Policy'], ['terms.html', 'Terms of Service'], ['data-deletion.html', 'Data Deletion'], ['legal.html', 'Policies']])(
    '%s is complete without any setting, and needs no script', async (name, title) => {
      const html = await page(name)
      expect(html).toContain(`<h1>${title}</h1>`)
      expect(html).not.toMatch(/%[A-Z_]+%|<script/)
    })

  it('names the owner and an address when they are set', async () => {
    set({ VITE_LEGAL_NAME: 'Rahman & <Sons>', VITE_LEGAL_EMAIL: 'privacy@example.test' })
    const html = await page('data-deletion.html')
    expect(html).toContain('run by Rahman &#38; &#60;Sons&#62;.')
    expect(html).toContain('<a href="mailto:privacy@example.test">privacy@example.test</a>')
    set({ VITE_LEGAL_EMAIL: 'x"><script>' })
    await expect(page('privacy.html')).rejects.toThrow(/plain email address/)
  })
})

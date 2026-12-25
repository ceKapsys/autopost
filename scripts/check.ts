// npm run check -- https://your-site: looks at the live site and project from outside, like a stranger would.
// Uses no login and no secret, and changes nothing.
import { project } from './session.ts'

const { url, key } = project()
const site = process.argv[2]?.replace(/\/+$/, '')
let failed = 0

async function check(what: string, fix: string, test: () => Promise<boolean>) {
  let ok = false, why = ''
  try { ok = await test() } catch (e) { why = ` (${(e as Error).message})` }
  if (!ok) failed++
  console.log(ok ? `ok      ${what}` : `FAILED  ${what}${why}\n        ${fix}`)
}
const get = (address: string, init: RequestInit = {}) => fetch(address, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init })
const api = (path: string, init: RequestInit = {}) => get(url + path, { ...init, headers: { apikey: key, ...init.headers } })

if (site) {
  console.log(`\nSite: ${site}`)
  const PROTECTION = 'Use the main address without random letters. On Vercel, see Settings > Deployment Protection.'
  let page = ''
  await check('The dashboard opens without a hosting login', PROTECTION, async () => {
    const r = await get(site)
    page = await r.text()
    return r.status === 200 && page.includes('id="root"')
  })
  await check('Every screen address opens the dashboard', 'wrangler.jsonc or vercel.json is not in use.', async () =>
    (await (await get(`${site}/oauth/consent`)).text()).includes('id="root"'))
  for (const [path, title] of [['privacy', 'Privacy Policy'], ['terms', 'Terms of Service'], ['data-deletion', 'Data Deletion']]) {
    await check(`The page "${title}" is public`, PROTECTION, async () => {
      const r = await get(`${site}/${path}`)
      return r.status === 200 && (await r.text()).includes(`<h1>${title}</h1>`)
    })
  }
  await check('Security headers are on', 'vercel.json or public/_headers was not deployed.', async () => {
    const h = (await get(site)).headers
    return !!h.get('content-security-policy')?.includes("frame-ancestors 'none'") && h.get('x-content-type-options') === 'nosniff'
  })
  await check('Plain http switches to https', 'In Cloudflare, open the domain, then SSL/TLS > Edge Certificates, and turn on Always Use HTTPS.', async () => {
    if (new URL(site).hostname.endsWith('.dev')) return true // browsers never open a .dev address over http
    return !!(await get(site.replace(/^https:/, 'http:'))).headers.get('location')?.startsWith('https://')
  })
  await check('It uses this project, and holds no secret key', 'Set both VITE_ values (GitHub variables, or Vercel for Production), then deploy again. If a secret key was used, replace that key in Supabase now.', async () => {
    const scripts = [...page.matchAll(/src="(\/assets\/[^"]+\.js)"/g)].map(m => m[1])
    const code = (await Promise.all(scripts.map(async s => (await get(site + s)).text()))).join('')
    const roles = [...code.matchAll(/eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)].map(m => Buffer.from(m[1], 'base64url').toString())
    return code.includes(url) && code.includes(key) && !/sb_secret_\w/.test(code) && !roles.some(r => r.includes('service_role'))
  })
}

console.log(`\nProject: ${url}`)
await check('Sign-up is closed', 'SETUP.md step 4.1', async () =>
  ((await (await api('/auth/v1/settings')).json()) as { disable_signup: boolean }).disable_signup === true)
for (const table of ['brands', 'posts', 'post_targets', 'comments', 'reply_drafts', 'audit_log']) {
  await check(`A stranger cannot read ${table}`, 'Run "npx supabase db push --remote".', async () => {
    const r = await api(`/rest/v1/${table}?select=*&limit=1`)
    return r.status === 401 || r.status === 403
  })
}
for (const worker of ['publish-worker', 'comments-sync', 'reply-worker']) {
  await check(`${worker} is deployed and refuses strangers`, 'npx supabase functions deploy --no-verify-jwt', async () => {
    const r = await api(`/functions/v1/${worker}`, { method: 'POST' })
    return r.status === 401 && (await r.text()) === 'Not allowed'
  })
}
await check('connect is deployed and refuses strangers', 'npx supabase functions deploy --no-verify-jwt', async () => {
  const r = await api('/functions/v1/connect', { method: 'POST', body: '{"action":"start","provider":"meta"}' })
  return r.status === 401 && (await r.text()).includes('Not allowed')
})
await check('The connector tells Claude where to sign in', 'npx supabase functions deploy --no-verify-jwt', async () => {
  const r = await get(`${url}/functions/v1/mcp`, { method: 'POST' })
  const meta = await (await get(`${url}/functions/v1/mcp/oauth-protected-resource`)).json() as { resource: string }
  return r.status === 401 && !!r.headers.get('www-authenticate')?.includes('resource_metadata=') && meta.resource === `${url}/functions/v1/mcp`
})
await check('Claude\'s sign-in is on, and no other app can register', 'DUET_SETUP.md step 2.2', async () => {
  const r = await get(`${url}/auth/v1/.well-known/oauth-authorization-server`)
  const meta = await r.json() as { authorization_endpoint?: string; registration_endpoint?: string }
  return r.status === 200 && !!meta.authorization_endpoint && !meta.registration_endpoint
})

console.log(failed ? `\n${failed} to fix.` : '\nAll good.')
process.exitCode = failed ? 1 : 0

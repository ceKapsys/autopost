// End-to-end checks through the real Supabase Auth, Data API and Storage.
// Skipped unless a local stack is running; use `npm run test:stack`.
import { randomUUID } from 'node:crypto'
import { Client, type OAuthClientProvider, type StoredOAuthTokens, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const { API_URL, PUBLISHABLE_KEY, SECRET_KEY, DB_URL } = process.env
const local = /^http:\/\/(127\.0\.0\.1|localhost):/.test(API_URL ?? '')

describe.skipIf(!local)('real stack', () => {
  const email = `owner-${randomUUID()}@example.test`
  const password = randomUUID()
  let db: pg.Client, mcp: Client, owner: string, claude: string, userId: string
  let brand: string, post: string, target: string

  const api = async (path: string, token: string | null, init: { method?: string; body?: unknown; key?: string } = {}) => {
    const key = init.key ?? PUBLISHABLE_KEY!
    const res = await fetch(API_URL + path, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: {
        apikey: key, 'content-type': 'application/json', prefer: 'return=representation',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : null }
  }
  const service = (path: string, init = {}) => api(path, null, { ...init, key: SECRET_KEY })
  const status = async () => (await db.query('select status from post_targets where id = $1', [target])).rows[0].status

  const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
  const MCP = new URL('/functions/v1/mcp', API_URL ?? 'http://127.0.0.1')
  let clientId: string, tokens: StoredOAuthTokens | undefined

  /** Connects the way Claude does: finds the sign-in page from the server's own 401, then the owner allows it. */
  const connectClaude = async () => {
    let verifier = '', code = ''
    const authProvider: OAuthClientProvider = {
      redirectUrl: CALLBACK,
      clientMetadata: { redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' },
      clientInformation: () => ({ client_id: clientId }),
      tokens: () => tokens,
      saveTokens: t => { tokens = t },
      saveCodeVerifier: v => { verifier = v },
      codeVerifier: () => verifier,
      redirectToAuthorization: async to => {
        const page = (await fetch(to, { redirect: 'manual' })).headers.get('location')!
        expect(page).toContain('/oauth/consent?')
        const id = new URL(page).searchParams.get('authorization_id')
        await api(`/auth/v1/oauth/authorizations/${id}`, owner)
        const done = await api(`/auth/v1/oauth/authorizations/${id}/consent`, owner, { body: { action: 'approve' } })
        code = new URL(done.body.redirect_url).searchParams.get('code')!
      },
    }
    const open = () => new StreamableHTTPClientTransport(MCP, { authProvider })
    const first = open()
    await expect(new Client({ name: 'test', version: '1' }).connect(first)).rejects.toThrow()
    await first.finishAuth(code)
    const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode: 'auto' } })
    await client.connect(open())
    return client
  }

  beforeAll(async () => {
    db = new pg.Client(DB_URL)
    await db.connect()
    await db.query('insert into private.allowed_emails values ($1)', [email])
    const made = await service('/auth/v1/admin/users', { body: { email, password, email_confirm: true } })
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    userId = made.body.id
    const login = await api('/auth/v1/token?grant_type=password', null, { body: { email, password } })
    expect(login.status).toBe(200)
    owner = login.body.access_token
    const app = await service('/auth/v1/admin/oauth/clients', { body: {
      client_name: 'Claude', redirect_uris: [CALLBACK], client_type: 'public', token_endpoint_auth_method: 'none' } })
    expect(app.status, JSON.stringify(app.body)).toBe(201)
    clientId = app.body.client_id
    mcp = await connectClaude()
    claude = tokens!.access_token
    brand = (await api('/rest/v1/brands?select=id', owner, { body: { name: 'Stack test' } })).body[0].id
    const account = (await service('/rest/v1/accounts?select=id',
      { body: { brand_id: brand, platform: 'facebook', platform_id: randomUUID(), name: 'Page' } })).body[0].id
    post = (await api('/rest/v1/posts?select=id', owner, { body: { brand_id: brand, base_text: 'হ্যালো' } })).body[0].id
    target = (await api('/rest/v1/post_targets?select=id', owner,
      { body: { post_id: post, account_id: account, final_text: 'হ্যালো', scheduled_at: '2030-01-01T00:00:00Z' } })).body[0].id
    expect((await api('/rest/v1/rpc/set_target_status', owner,
      { body: { target_id: target, new_status: 'pending_approval' } })).status).toBe(204)
  }, 30_000)

  afterAll(async () => {
    if (!db) return
    await db.query('delete from post_targets where post_id = $1', [post])
    await db.query('delete from posts where id = $1', [post])
    await db.query('delete from accounts where brand_id = $1', [brand])
    await db.query('delete from brands where id = $1', [brand])
    await mcp?.close()
    await db.query('delete from auth.oauth_clients where id = $1', [clientId ?? randomUUID()])
    await db.query('delete from auth.users where id = $1', [userId])
    await db.query('delete from private.allowed_emails where email = $1', [email])
    await db.end()
  })

  it('refuses public sign-up, even for the allow-listed address', async () => {
    for (const e of [`x-${randomUUID()}@example.test`, email]) {
      const r = await api('/auth/v1/signup', null, { body: { email: e, password: randomUUID() } })
      expect(r.status).toBeGreaterThanOrEqual(400)
      expect(r.body.access_token).toBeUndefined()
    }
  })

  it('refuses reads without signing in', async () => {
    for (const t of ['brands', 'posts', 'accounts', 'audit_log']) {
      expect((await api(`/rest/v1/${t}`, null)).status, t).toBeGreaterThanOrEqual(400)
    }
  })

  it('accepts the OAuth token as genuine but shows it nothing', async () => {
    const r = await api('/rest/v1/brands', claude)
    expect(r).toEqual({ status: 200, body: [] })
  })

  it('lets neither Claude nor the workers approve through the API', async () => {
    const items = { items: [{ id: target, revision: 1 }] }
    expect((await api('/rest/v1/rpc/approve_targets', claude, { body: items })).status).toBe(403)
    expect((await service('/rest/v1/rpc/approve_targets', { body: items })).status).toBe(403)
    const patch = { method: 'PATCH', body: { status: 'approved', approved_by: userId, approved_at: '2026-01-01T00:00:00Z' } }
    expect((await api(`/rest/v1/post_targets?id=eq.${target}`, claude, patch)).status).toBe(403)
    expect((await service(`/rest/v1/post_targets?id=eq.${target}`, patch)).status).toBe(403)
    expect(await status()).toBe('pending_approval')
  })

  it('lets the owner approve', async () => {
    const r = await api('/rest/v1/rpc/approve_targets', owner, { body: { items: [{ id: target, revision: 1 }] } })
    expect(r).toEqual({ status: 200, body: 1 })
    expect(await status()).toBe('approved')
  })

  it('does not expose the private schema or tokens', async () => {
    const res = await fetch(`${API_URL}/rest/v1/allowed_emails`, {
      headers: { apikey: PUBLISHABLE_KEY!, authorization: `Bearer ${owner}`, 'accept-profile': 'private' },
    })
    expect(res.status).toBe(406)
    const r = await api('/rest/v1/rpc/get_account_token', owner, { body: { p_account: randomUUID() } })
    expect(r.status).toBe(403)
  })

  it('stores tokens encrypted in Vault', async () => {
    const { rows: [a] } = await db.query('select id from accounts where brand_id = $1', [brand])
    const secret = `token-${randomUUID()}`
    expect((await service('/rest/v1/rpc/set_account_token',
      { body: { p_account: a.id, p_token: secret, p_expires_at: '2030-01-01T00:00:00Z' } })).status).toBe(204)
    expect((await service('/rest/v1/rpc/get_account_token', { body: { p_account: a.id } })).body).toBe(secret)
    const { rows: [v] } = await db.query(`select s.id, s.secret from vault.secrets s
      join private.account_tokens t on t.vault_secret_id = s.id where t.account_id = $1`, [a.id])
    expect(v.secret).not.toContain(secret)
    await db.query('delete from vault.secrets where id = $1', [v.id])
  })

  it('allows media uploads only from the dashboard, readable by exact address', async () => {
    const path = `${randomUUID()}/${randomUUID()}.jpg`
    const put = (token: string, p: string) => fetch(`${API_URL}/storage/v1/object/media/${p}`, {
      method: 'POST', body: Buffer.from([0xff, 0xd8, 0xff]),
      headers: { apikey: PUBLISHABLE_KEY!, authorization: `Bearer ${token}`, 'content-type': 'image/jpeg' },
    })
    expect((await put(claude, path)).ok).toBe(false)
    expect((await put(owner, 'guessable.jpg')).ok).toBe(false)
    expect((await put(owner, path)).status).toBe(200)
    expect((await fetch(`${API_URL}/storage/v1/object/public/media/${path}`)).status).toBe(200)
    const list = (token: string) => api('/storage/v1/object/list/media', token, { body: { prefix: path.split('/')[0] } })
    expect((await list(claude)).body).toEqual([])
    const del = await fetch(`${API_URL}/storage/v1/object/media/${path}`, {
      method: 'DELETE', headers: { apikey: PUBLISHABLE_KEY!, authorization: `Bearer ${owner}` },
    })
    expect(del.status).toBe(200)
  })

  it('lets Claude save a draft through the real sign-in, and the owner see it', async () => {
    const call = async (name: string, args = {}) => {
      const r = await mcp.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }
      expect(r.isError, r.content[0].text).toBeFalsy()
      return JSON.parse(r.content[0].text)
    }
    const mine = (await call('list_brands')).brands.find((b: { brand_id: string }) => b.brand_id === brand)
    const made = await call('create_post_draft', { brand_id: brand, idempotency_key: 'stack-test-1', title: 'ক', base_text: 'হ্যালো',
      versions: [{ account_id: mine.accounts[0].account_id, text: 'হ্যালো', time: mine.accounts[0].free_slots[0].time }] })
    const seen = await api(`/rest/v1/post_targets?select=id,status,final_text,posts(created_by)&post_id=eq.${made.post.post_id}`, owner)
    expect(seen.body).toEqual([expect.objectContaining({ status: 'pending_approval', final_text: 'হ্যালো', posts: { created_by: 'claude' } })])
    await db.query('delete from posts where id = $1', [made.post.post_id])
  })

  it('does not accept the owner\'s dashboard token as Claude', async () => {
    const r = await fetch(MCP, { method: 'POST', headers: { authorization: `Bearer ${owner}` } })
    expect(r.status).toBe(401)
  })

  it('gives Claude\'s token no power over the owner\'s login', async () => {
    const tries: [string, string, unknown?][] = [
      ['PUT', '/auth/v1/user', { password: 'attacker-password-1' }], ['PUT', '/auth/v1/user', { email: 'evil@example.test' }],
      ['POST', '/auth/v1/factors', { factor_type: 'totp' }], ['GET', '/auth/v1/user/oauth/grants'],
      ['POST', `/auth/v1/oauth/authorizations/${randomUUID()}/consent`, { action: 'approve' }],
    ]
    for (const [method, path, body] of tries) {
      const r = await api(path, claude, { method, body })
      expect(r.status, `${method} ${path}`).toBe(403)
      expect(r.body.msg).toMatch(/OAuth client access tokens are not allowed/)
    }
    const swap = await api('/auth/v1/token?grant_type=refresh_token', null, { body: { refresh_token: tokens!.refresh_token } })
    expect(swap.status).toBe(400)
    expect((await api('/auth/v1/token?grant_type=password', null, { body: { email, password } })).status).toBe(200)
  })

  it('starts connecting an account for the owner only', async () => {
    const REDIRECT = 'https://dash.example.test/connect'
    const start = (token: string | null) => api('/functions/v1/connect', token, { body: { action: 'start', provider: 'meta', redirect: REDIRECT } })
    expect((await start(null)).status).toBe(401)
    // This stack has no keys from Meta, so the function stops there and says what is missing.
    expect(await start(owner)).toMatchObject({ status: 400, body: { error: expect.stringMatching(/META_APP_ID and META_APP_SECRET/) } })
    // The step after that is the database's, reached here directly.
    const ask = (token: string) => api('/rest/v1/rpc/start_connect', token, { body: { p_provider: 'meta', p_redirect: REDIRECT } })
    expect(await ask(owner)).toMatchObject({ status: 200, body: expect.stringMatching(/^\w{40,}$/) })
    expect((await ask(tokens!.access_token)).status).toBeGreaterThanOrEqual(400)
    const finish = (token: string) => api('/functions/v1/connect', token, { body: { action: 'finish', state: 'made-up', code: 'x' } })
    expect(await finish(owner)).toMatchObject({ status: 400, body: { error: expect.stringMatching(/already used or is too old/) } })
    expect(await finish(tokens!.access_token)).toMatchObject({ status: 400, body: { error: 'Not allowed.' } })
  })

  it('lets nobody register another app, or send the code elsewhere', async () => {
    const r = await api('/auth/v1/oauth/clients/register', null, { body: { client_name: 'x', redirect_uris: ['https://evil.test/cb'] } })
    expect(r.status).toBe(403)
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: 'https://evil.test/cb', state: 's',
      code_challenge: 'x'.repeat(43), code_challenge_method: 'S256' })
    const bad = await fetch(`${API_URL}/auth/v1/oauth/authorize?${q}`, { redirect: 'manual' })
    expect(bad.headers.get('location') ?? '').not.toContain('authorization_id')
  })

  it('renews its own access, and loses it at once when disconnected', async () => {
    const renew = () => fetch(`${API_URL}/auth/v1/oauth/token`, { method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens!.refresh_token!, client_id: clientId }) })
    const r = await renew()
    expect(r.status).toBe(200)
    tokens = await r.json() as StoredOAuthTokens
    const ask = () => fetch(MCP, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), headers: {
      authorization: `Bearer ${tokens!.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' } })
    expect((await ask()).status).toBe(200)
    expect((await api(`/auth/v1/user/oauth/grants?client_id=${clientId}`, owner, { method: 'DELETE' })).status).toBeLessThan(300)
    expect((await ask()).status).toBe(401)
    expect((await renew()).status).toBeGreaterThanOrEqual(400)
  })
})

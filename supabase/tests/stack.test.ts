// End-to-end checks through the real Supabase Auth, Data API and Storage.
// Skipped unless a local stack is running; use `npm run test:stack`.
import { createHmac, randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const { API_URL, PUBLISHABLE_KEY, SECRET_KEY, JWT_SECRET, DB_URL } = process.env
const local = /^http:\/\/(127\.0\.0\.1|localhost):/.test(API_URL ?? '')

describe.skipIf(!local)('real stack', () => {
  const email = `owner-${randomUUID()}@example.test`
  const password = randomUUID()
  let db: pg.Client, owner: string, claude: string, userId: string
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

  /** The token Supabase would give an OAuth client: the owner's own claims plus client_id. */
  const asOAuthClient = (token: string) => {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
    const head = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ ...claims, client_id: randomUUID() })}`
    return `${head}.${createHmac('sha256', JWT_SECRET!).update(head).digest('base64url')}`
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
    claude = asOAuthClient(owner)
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
})

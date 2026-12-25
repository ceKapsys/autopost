// End-to-end checks through the real Supabase Auth, Data API and Storage.
// Skipped unless a local stack is running; use `npm run test:stack`.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Client, type OAuthClientProvider, type StoredOAuthTokens, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { supabaseBackend } from '../functions/_shared/backend'
import { mockPlatform } from '../functions/_shared/mock'
import { runWorker } from '../functions/_shared/worker'
import { loadCodecs } from '../functions/mcp/codecs'
import { mp4, paint } from './pictures'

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
  const forms: string[] = []
  const call = async (name: string, args = {}) => {
    const r = await mcp.callTool({ name, arguments: args }, { timeout: 60_000 }) as { isError?: boolean; content: { text: string }[] }
    expect(r.isError, r.content[0].text).toBeFalsy()
    return JSON.parse(r.content[0].text)
  }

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
    const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode: 'auto' }, capabilities: { elicitation: { form: {} } } })
    client.setRequestHandler('elicitation/create', async r => { forms.push((r.params as { message: string }).message); return { action: 'accept', content: { decision: 'approve' } } })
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

  it('keeps files private: only the dashboard uploads, and only a signed link opens them', async () => {
    const path = `${randomUUID()}/${randomUUID()}.jpg`
    const put = (token: string, p: string) => fetch(`${API_URL}/storage/v1/object/media/${p}`, {
      method: 'POST', body: Buffer.from([0xff, 0xd8, 0xff]),
      headers: { apikey: PUBLISHABLE_KEY!, authorization: `Bearer ${token}`, 'content-type': 'image/jpeg' },
    })
    expect((await put(claude, path)).ok).toBe(false)
    expect((await put(owner, 'guessable.jpg')).ok).toBe(false)
    expect((await put(owner, path)).status).toBe(200)
    for (const where of ['public/media', 'media', 'authenticated/media']) expect((await fetch(`${API_URL}/storage/v1/object/${where}/${path}`)).ok, where).toBe(false)
    const sign = (token: string) => api('/storage/v1/object/sign/media', token, { body: { expiresIn: 3600, paths: [path] } })
    const [mine] = (await sign(owner)).body
    expect((await fetch(`${API_URL}/storage/v1${mine.signedURL}`)).status).toBe(200)
    expect((await fetch(`${API_URL}/storage/v1${mine.signedURL.replace(path, `${randomUUID()}/${randomUUID()}.jpg`)}`)).ok).toBe(false)
    expect((await sign(claude)).body).toEqual([expect.objectContaining({ signedURL: null })]) // not in Claude's library
    // What a platform gets.
    expect((await fetch(await supabaseBackend(API_URL!, SECRET_KEY!).mediaUrl(path))).status).toBe(200)
    const list = (token: string) => api('/storage/v1/object/list/media', token, { body: { prefix: path.split('/')[0] } })
    expect((await list(claude)).body).toEqual([])
    const del = await fetch(`${API_URL}/storage/v1/object/media/${path}`, {
      method: 'DELETE', headers: { apikey: PUBLISHABLE_KEY!, authorization: `Bearer ${owner}` },
    })
    expect(del.status).toBe(200)
  })

  it('lets Claude save a draft through the real sign-in, and the owner see it', async () => {
    const mine = (await call('list_brands')).brands.find((b: { brand_id: string }) => b.brand_id === brand)
    const made = await call('create_post_draft', { brand_id: brand, idempotency_key: 'stack-test-1', title: 'ক', base_text: 'হ্যালো',
      versions: [{ account_id: mine.accounts[0].account_id, text: 'হ্যালো', time: mine.accounts[0].free_slots[0].time }] })
    const seen = await api(`/rest/v1/post_targets?select=id,status,final_text,posts(created_by)&post_id=eq.${made.post.post_id}`, owner)
    expect(seen.body).toEqual([expect.objectContaining({ status: 'pending_approval', final_text: 'হ্যালো', posts: { created_by: 'claude' } })])
    await db.query('delete from posts where id = $1', [made.post.post_id])
  })

  it('takes a photo and a video from Claude, shows the owner a form, and posts only after the answer', async () => {
    const codecs = loadCodecs(async p => readFileSync(new URL(`../../node_modules/@jsquash/${p}`, import.meta.url)))
    const mine = (await call('list_brands')).brands.find((b: { brand_id: string }) => b.brand_id === brand)
    const ids: string[] = []
    let made: { post_id: string; revision: number } | undefined
    const here = async (bucket: string) => (await db.query('select name from storage.objects where bucket_id = $1 and name like $2 order by name', [bucket, `${brand}/%`])).rows.map(r => r.name)
    try {
      const send = async (file: Uint8Array, type: string, key: string) => {
        const args = { brand_id: brand, filename: 'ছবি', mime_type: type, size_bytes: file.length, idempotency_key: key }
        const up = await call('request_media_upload', args)
        ids.push(up.media_id)
        expect(new URL(up.upload_url).origin).toBe(API_URL)
        expect(await call('request_media_upload', args)).toMatchObject({ media_id: up.media_id, already_existed: true })
        const put = (t = type) => fetch(up.upload_url, { method: 'PUT', body: file as BodyInit, headers: { 'content-type': t } })
        expect((await put('text/html')).ok).toBe(false)
        const r = await put()
        expect(r.status, await r.text()).toBe(200)
        expect((await put()).ok).toBe(false) // one file for each link
        for (const where of ['public/inbox', 'inbox']) expect((await fetch(`${API_URL}/storage/v1/object/${where}/${brand}/${up.media_id}`)).ok).toBe(false)
        return call('confirm_media_upload', { media_id: up.media_id })
      }
      const open = async (link: string) => {
        const res = await fetch(link)
        return [res.status, res.headers.get('content-type'), (await res.arrayBuffer()).byteLength]
      }
      // As large as the photos of most phones.
      const photo = await send(await codecs.encode(paint(4032, 3024)), 'image/jpeg', 'stack-photo')
      expect(photo).toMatchObject({ status: 'ready', kind: 'photo', width: 1440, height: 1080 })
      expect(await open(photo.preview_url)).toEqual([200, 'image/jpeg', photo.size_bytes])

      const clip = new Uint8Array(45 * 1024 * 1024) // nearly the largest that is allowed
      const real = mp4({ seconds: 30, brand: 'qt  ' }), rest = new DataView(clip.buffer)
      clip.set(real); rest.setUint32(real.length, clip.length - real.length); clip.set(new TextEncoder().encode('free'), real.length + 4)
      const video = await send(clip, 'video/quicktime', 'stack-video')
      expect(video).toMatchObject({ status: 'ready', kind: 'video', mime_type: 'video/quicktime', width: 1280, height: 720, duration_ms: 30_000 })
      expect(await open(video.preview_url)).toEqual([200, 'video/quicktime', clip.length])

      expect(await send(new TextEncoder().encode('hello there, no picture'), 'image/png', 'stack-bad')).toMatchObject({ status: 'rejected', rejection_reason: expect.stringMatching(/Only JPEG/) })
      const inside = await mcp.callTool({ name: 'import_media_from_url', arguments: { brand_id: brand, url: 'https://169.254.169.254/x.jpg', idempotency_key: 'stack-inside' } }) as { isError?: boolean; content: { text: string }[] }
      expect(inside).toMatchObject({ isError: true, content: [{ text: 'The address must be a public website.' }] })

      // The worker empties the place where files arrive, and leaves the checked ones.
      expect((await here('inbox')).sort()).toEqual(ids.map(i => `${brand}/${i}`).sort())
      const backend = supabaseBackend(API_URL!, SECRET_KEY!)
      await runWorker(backend, () => mockPlatform(backend))
      expect(await here('inbox')).toEqual([])
      expect(await here('media')).toEqual([`${brand}/${photo.media_id}.jpg`, `${brand}/${video.media_id}.mov`].sort())

      made = (await call('create_post_draft', { brand_id: brand, idempotency_key: 'stack-test-2', title: 'ছবি', base_text: 'ছবি',
        versions: [{ account_id: mine.accounts[0].account_id, text: 'ছবি', time: mine.accounts[0].free_slots[1].time, media: [{ media_id: photo.media_id, alt_text: 'লাল' }] }] })).post
      expect(made).toMatchObject({ versions: [{ status: 'pending_approval', still_needs: null, media: [{ media_id: photo.media_id, alt_text: 'লাল' }] }] })
      const swapped = await call('update_post_draft', { post_id: made!.post_id, revision: made!.revision, versions: [{ account_id: mine.accounts[0].account_id, media: [{ media_id: video.media_id }] }] })
      expect(swapped.post.versions[0].media).toMatchObject([{ position: 1, media_id: video.media_id, preview_url: expect.stringMatching(/^http.*token=/) }])
      expect((await call('list_media', { brand_id: brand, limit: 2 })).next_cursor).toBeTruthy()
      expect(await call('delete_media', { media_id: photo.media_id })).toEqual({ media_id: photo.media_id, deleted: true })
      await runWorker(backend, () => mockPlatform(backend))
      expect(await here('media')).toEqual([`${brand}/${video.media_id}.mov`])

      const [now] = (await call('get_calendar', { post_id: made!.post_id })).posts
      const ask = () => mcp.callTool({ name: 'approve_post', arguments: { post_id: now.post_id, revision: now.revision } }) as Promise<{ isError?: boolean; content: { text: string }[] }>
      expect((await ask()).content[0].text).toMatch(/turned off/)
      expect(await api('/rest/v1/rpc/claude_approval', claude, { body: { p_on: true } })).toMatchObject({ status: 403 })
      expect(await api('/rest/v1/rpc/claude_approval', owner, { body: { p_on: true } })).toEqual({ status: 200, body: true })
      expect(JSON.parse((await ask()).content[0].text)).toMatchObject({ approved: 1, post: { versions: [{ status: 'approved' }] } })
      expect(forms).toEqual([expect.stringMatching(/ছবি\n\n1\. video: no description\nhttp/)])
      expect(await call('hold_post', { post_id: now.post_id })).toMatchObject({ held: 1, post: { versions: [{ status: 'pending_approval' }] } })
    } finally {
      await api('/rest/v1/rpc/claude_approval', owner, { body: { p_on: false } })
      for (const bucket of ['inbox', 'media']) await service(`/storage/v1/object/${bucket}`, { method: 'DELETE', body: { prefixes: [...await here(bucket), 'none'] } })
      if (made) await db.query('delete from posts where id = $1', [made.post_id])
      await db.query('delete from media where brand_id = $1', [brand])
    }
  }, 90_000)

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

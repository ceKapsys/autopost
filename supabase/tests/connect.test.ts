import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { BadToken, databaseError, type Rpc } from '../functions/_shared/rpc'
import { connectEndpoint, META_SCOPES, type Secrets } from '../functions/connect/connect'
import { type Actor, as, claims, type Db, openDb, OWNER, STRANGER } from './db'
import { APP, fakePlatforms, GOOGLE_APP, googleError, IG, LINKEDIN_APP, TOKENS } from './fake'

const HOME = 'https://dash.example.test/connect'
const SECRETS: Secrets = { META_APP_ID: APP.id, META_APP_SECRET: APP.secret, LINKEDIN_CLIENT_ID: LINKEDIN_APP.id, LINKEDIN_CLIENT_SECRET: LINKEDIN_APP.secret,
  GOOGLE_CLIENT_ID: GOOGLE_APP.id, GOOGLE_CLIENT_SECRET: GOOGLE_APP.secret }
type Provider = 'meta' | 'linkedin' | 'youtube'
let db: Db, fake: ReturnType<typeof fakePlatforms>, endpoint: (r: Request) => Promise<Response>
let brand: string, answers: string[], logged: string[]

const call = (who: Actor, fn: string, args: Record<string, unknown> = {}) => {
  const names = Object.keys(args)
  return as(db, who, `select ${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`,
    Object.values(args).map(v => v !== null && typeof v === 'object' ? JSON.stringify(v) : v)).then(r => r[0]?.r)
}
const rpcAs = (who: Actor): Rpc => (fn, args) => call(who, fn, args).catch(e => { throw databaseError(e.code, e.message) })
const make = (secrets = SECRETS) => connectEndpoint({
  asUser: token => { if (!(token in claims)) throw new BadToken('bad'); return rpcAs(token as Actor) },
  asServer: rpcAs('service'), secrets, fetcher: fake.fetcher,
})
async function ask(who: string | null, body: unknown) {
  const r = await endpoint(new Request('https://x.test/connect', { method: 'POST', body: JSON.stringify(body), headers: who ? { authorization: `Bearer ${who}` } : {} }))
  const text = await r.text()
  answers.push(text)
  return { status: r.status, ...JSON.parse(text) } as { status: number; error?: string; url: string; found: number; missing: string[] }
}
const start = async (provider: Provider = 'meta', who = 'human') => {
  const r = await ask(who, { action: 'start', provider, redirect: HOME })
  return r.url ? new URL(r.url) : r
}
const signIn = async (provider: Provider = 'meta') => {
  const url = await start(provider) as URL
  return ask('human', { action: 'finish', state: url.searchParams.get('state'), code: 'good-code' })
}
const found = (): Promise<{ id: string; platform: string; name: string; brand_id: string | null }[]> => call('human', 'list_found_accounts')
const choose = async (pick: (a: { platform: string }) => boolean = () => true, brand_id = brand) =>
  call('human', 'connect_accounts', { p_choices: (await found()).filter(pick).map(a => ({ id: a.id, brand_id })) })
const accounts = () => db.q('select id, platform, platform_id, name, status, token_expires_at from accounts order by platform')
const secrets = async () => (await db.q('select decrypted_secret s from vault.decrypted_secrets order by 1')).map(r => r.s)

beforeAll(async () => { db = await openDb() }, 60_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  answers = []; logged = []
  for (const k of ['log', 'error', 'warn'] as const) vi.spyOn(console, k).mockImplementation((...a) => { logged.push(a.join(' ')) })
  await db.q('begin')
  await db.q('delete from vault.secrets')
  await db.q(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'owner.test@example.test', now()), ($2, 'stranger@example.test', now())`, [OWNER, STRANGER])
  await db.q(`insert into private.allowed_emails values ('owner.test@example.test')`)
  brand = (await as(db, 'human', `insert into brands (name) values ('Shop') returning id`))[0].id
  fake = fakePlatforms()
  endpoint = make()
})
afterEach(async () => {
  const seen = JSON.stringify([answers, logged, await found().catch(() => null), await accounts(), await db.q('select * from audit_log'), await call('human', 'export_backup')])
  await db.q('rollback')
  vi.restoreAllMocks()
  for (const secret of [...Object.values(TOKENS), APP.secret, LINKEDIN_APP.secret, GOOGLE_APP.secret, 'good-code']) expect(seen).not.toContain(secret)
})

describe('connecting Facebook and Instagram', () => {
  it('goes to Facebook, comes back, and keeps only what the owner chose', async () => {
    fake.state.pages.push({ id: '1002', name: 'Second', access_token: `${TOKENS.page}-2`, tasks: ['MANAGE'] },
      { id: '1003', name: 'Only looking', access_token: 'x', tasks: ['ANALYZE'] })
    const url = await start() as URL
    expect(url.origin + url.pathname).toBe('https://www.facebook.com/v27.0/dialog/oauth')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: APP.id, redirect_uri: HOME, response_type: 'code', scope: META_SCOPES.join(',') })

    expect(await ask('human', { action: 'finish', state: url.searchParams.get('state'), code: 'good-code' })).toEqual({ status: 200, found: 3, missing: [] })
    expect(new Set((await found()).map(a => `${a.platform} ${a.name} ${a.brand_id}`)))
      .toEqual(new Set(['instagram @my.shop null', 'facebook Second null', 'facebook আমার পেজ null']))
    expect(await accounts()).toEqual([])

    expect(await choose(a => a.platform === 'instagram')).toBe(1)
    expect(await accounts()).toEqual([expect.objectContaining({ platform: 'instagram', platform_id: IG, name: '@my.shop', status: 'active', token_expires_at: null })])
    expect(await found()).toEqual([])
    expect(await secrets()).toEqual([TOKENS.page]) // the owner's own token and the tokens not chosen are gone
    expect(await call('service', 'get_account_token', { p_account: (await accounts())[0].id })).toBe(TOKENS.page)
    expect(await db.q('select count(*)::int n from schedule_slots')).toEqual([{ n: 3 }])
  })

  it('uses a login configuration when there is one', async () => {
    endpoint = make({ ...SECRETS, META_CONFIG_ID: 'cfg' })
    const { searchParams } = await start() as URL
    expect([searchParams.get('config_id'), searchParams.get('scope')]).toEqual(['cfg', null])
  })

  it('says which permissions were left out', async () => {
    fake.state.granted = META_SCOPES.filter(s => s !== 'pages_manage_posts')
    expect((await signIn()).missing).toEqual(['pages_manage_posts'])
  })

  it('renews the connection of an account that is already here, and holds back what is overdue', async () => {
    await signIn(); await choose()
    const fb = (await accounts()).find(a => a.platform === 'facebook')!.id
    const post = (at: string) => call('human', 'save_post', { p: { brand_id: brand, title: '', base_text: 'x', link_url: null, action: 'approve', targets: [{ account_id: fb, final_text: 'x', scheduled_at: at }] } })
    const late = await post(new Date().toISOString()), later = await post('2030-01-01T10:00:00Z')
    await db.q('alter table post_targets disable trigger user')
    await db.q(`update post_targets set scheduled_at = now() - interval '2 days' where post_id = $1`, [late])
    await db.q('alter table post_targets enable trigger user')
    await call('service', 'account_needs_reconnect', { p_account: fb })
    expect(await call('service', 'claim_publish', { p_private_files: true })).toBeNull()

    fake.state.pages[0].name = 'New name'
    await signIn()
    expect((await found()).map(a => a.brand_id)).toEqual([brand, brand])
    await choose()
    expect(await accounts()).toEqual([expect.objectContaining({ id: fb, name: 'New name', status: 'active' }), expect.objectContaining({ platform: 'instagram' })])
    expect(await secrets()).toEqual([TOKENS.page, TOKENS.page]) // the old ones are gone
    const status = async (p: string) => (await db.q('select status from post_targets where post_id = $1', [p]))[0].status
    expect([await status(late), await status(later)]).toEqual(['pending_approval', 'approved'])
  })

  it('does not move an account with posts to another brand', async () => {
    await signIn(); await choose()
    const fb = (await accounts())[0].id
    await call('human', 'save_post', { p: { brand_id: brand, title: '', base_text: 'x', link_url: null, action: 'draft', targets: [{ account_id: fb, final_text: 'x', scheduled_at: null }] } })
    const other = (await as(db, 'human', `insert into brands (name) values ('Other') returning id`))[0].id
    await signIn()
    await expect(choose(a => a.platform === 'facebook', other)).rejects.toThrow(/under the brand Shop/)
    expect(await choose(a => a.platform === 'instagram', other)).toBe(1) // unused, so it may move
  })

  it('removes the token when the owner disconnects', async () => {
    await signIn(); await choose(a => a.platform === 'facebook')
    await call('human', 'disconnect_account', { p_account: (await accounts())[0].id })
    expect(await secrets()).toEqual([])
  })
})

it('connects a LinkedIn profile, with the day it runs out', async () => {
  const url = await start('linkedin') as URL
  expect(url.origin + url.pathname).toBe('https://www.linkedin.com/oauth/v2/authorization')
  expect(url.searchParams.get('scope')).toBe('openid profile w_member_social')
  expect(await signIn('linkedin')).toEqual({ status: 200, found: 1, missing: [] })
  await choose()
  const [a] = await accounts()
  expect(a).toMatchObject({ platform: 'linkedin', platform_id: 'member-1', name: 'মালিক Owner', status: 'active' })
  expect((a.token_expires_at.getTime() - Date.now()) / 86_400_000).toBeCloseTo(60, 1)
  expect(await db.q('select weekday from schedule_slots order by 1')).toEqual([{ weekday: 1 }, { weekday: 3 }])
})

describe('YouTube', () => {
  it('connects a channel with the lasting token, and without an end', async () => {
    const url = await start('youtube') as URL
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ scope: 'https://www.googleapis.com/auth/youtube.force-ssl', access_type: 'offline', prompt: 'consent select_account', redirect_uri: HOME })
    expect(await signIn('youtube')).toEqual({ status: 200, found: 1, missing: [] })
    await choose()
    expect(await accounts()).toEqual([expect.objectContaining({ platform: 'youtube', platform_id: 'UC1', name: 'আমার চ্যানেল', status: 'active', token_expires_at: null })])
    expect(await secrets()).toEqual([TOKENS.google]) // not the one that ends after an hour
  })

  it('keeps a second channel next to the first', async () => {
    await signIn('youtube'); await choose()
    fake.state.channels = [{ id: 'UC2', snippet: { title: 'Second' } }]
    await signIn('youtube'); await choose()
    expect((await accounts()).map(a => a.platform_id).sort()).toEqual(['UC1', 'UC2'])
  })

  it('knows that the access of an app in testing ends', async () => {
    fake.state.google = { refresh_token_expires_in: 604_799 }
    await signIn('youtube'); await choose()
    expect(((await accounts())[0].token_expires_at.getTime() - Date.now()) / 86_400_000).toBeCloseTo(7, 1)
  })

  it.each([
    ['the box was not ticked', () => { fake.state.google = { scope: 'openid' } }, /tick the box/],
    ['the access would not last', () => { fake.state.google = { refresh_token: undefined } }, /one hour only/],
    ['there is no channel', () => { fake.state.channels = [] }, /no YouTube channel here/],
    ['the API is not switched on', () => { fake.state.before = c => c.path === '/youtube/v3/channels'
      ? googleError(403, 'accessNotConfigured', 'YouTube Data API v3 has not been used in project 1 before or it is disabled.') : undefined }, /has not been used in project/],
  ])('says what to do when %s', async (_n, change, said) => {
    change()
    expect(await signIn('youtube')).toMatchObject({ status: 400, error: expect.stringMatching(said) })
    expect(await secrets()).toEqual([])
  })
})

describe('nobody else can connect anything', () => {
  it.each(['claude', 'stranger', 'anon', 'service'])('refuses %s', async who => {
    expect(await ask(who, { action: 'start', provider: 'meta', redirect: HOME })).toMatchObject({ status: 400, error: 'Not allowed.' })
    const state = (await start() as URL).searchParams.get('state')
    expect(await ask(who, { action: 'finish', state, code: 'good-code' })).toMatchObject({ status: 400, error: 'Not allowed.' })
    expect(fake.calls).toEqual([])
  })

  it('refuses a missing or unknown sign-in', async () => {
    for (const who of [null, 'nobody']) expect((await ask(who, { action: 'start', provider: 'meta', redirect: HOME })).status).toBe(401)
  })

  it('accepts an answer only once, only soon, and only one the owner asked for', async () => {
    const finish = (state: unknown) => ask('human', { action: 'finish', state, code: 'good-code' })
    expect((await finish('made-up')).error).toMatch(/already used or is too old/)
    expect((await finish(null)).error).toMatch(/already used or is too old/)
    const state = (await start() as URL).searchParams.get('state')
    expect((await finish(state)).found).toBe(2)
    expect((await finish(state)).error).toMatch(/already used/)

    const old = (await start() as URL).searchParams.get('state')
    await db.q(`update private.connect_states set created_at = now() - interval '16 minutes'`)
    expect((await finish(old)).error).toMatch(/too old/)

    const theirs = (await start() as URL).searchParams.get('state')
    await db.q('update private.connect_states set user_id = $1', [STRANGER])
    expect((await finish(theirs)).error).toMatch(/already used/)
  })

  it('sends the answer only to a dashboard address', async () => {
    for (const redirect of ['http://dash.example.test/connect', 'https://dash.example.test/other', 'https://a.test/connect?x=1', 'javascript:alert(1)', '']) {
      expect((await ask('human', { action: 'start', provider: 'meta', redirect })).error, redirect).toMatch(/https address/)
    }
  })

  it('keeps found accounts from Claude, and forgets them after an hour', async () => {
    await signIn()
    for (const who of ['claude', 'stranger'] as Actor[]) expect(await call(who, 'list_found_accounts')).toEqual([])
    const p_choices = (await found()).map(a => ({ id: a.id, brand_id: brand }))
    await expect(call('claude', 'connect_accounts', { p_choices })).rejects.toThrow(/Not allowed/)
    await expect(call('human', 'store_found_accounts', { p_user: OWNER, p_found: [] })).rejects.toThrow(/permission denied/)
    await db.q(`update private.found_accounts set found_at = now() - interval '61 minutes'`)
    expect(await found()).toEqual([])
    await expect(call('human', 'connect_accounts', { p_choices })).rejects.toThrow(/too old/)
    await db.q('select private.tick()')
    expect(await secrets()).toEqual([])
  })
})

it('explains a refusal without repeating the secrets it holds', async () => {
  for (const provider of ['meta', 'linkedin', 'youtube'] as const) {
    const state = (await start(provider) as URL).searchParams.get('state')
    const r = await ask('human', { action: 'finish', state, code: 'WRONG-CODE' })
    expect(r).toMatchObject({ status: 400, error: expect.stringMatching(/refused/) })
    expect(r.error).not.toContain('WRONG-CODE')
  }
})

it('keeps the App Secret out of errors and logs when the network fails', async () => {
  fake.state.before = c => new Error(`error sending request for url (${c.url.href})`)
  for (const provider of ['meta', 'linkedin', 'youtube'] as const) {
    const state = (await start(provider) as URL).searchParams.get('state')
    expect((await ask('human', { action: 'finish', state, code: 'good-code' })).status).toBeGreaterThanOrEqual(400)
  }
  expect(fake.calls).toHaveLength(3) // afterEach then looks for the secrets in every answer and log line
})

it('says exactly what to set up when a key is missing', async () => {
  endpoint = make({})
  expect((await ask('human', { action: 'start', provider: 'meta', redirect: HOME })).error).toMatch(/META_APP_ID and META_APP_SECRET.*Secrets.*META_SETUP/)
  expect((await ask('human', { action: 'start', provider: 'linkedin', redirect: HOME })).error).toMatch(/LINKEDIN_CLIENT_ID.*LINKEDIN_SETUP/)
  expect((await ask('human', { action: 'start', provider: 'youtube', redirect: HOME })).error).toMatch(/GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.*Secrets.*YOUTUBE_SETUP/)
})

it('lets the browser ask first', async () => {
  const r = await endpoint(new Request('https://x.test/connect', { method: 'OPTIONS' }))
  expect([r.status, r.headers.get('access-control-allow-origin'), r.headers.get('access-control-allow-credentials')]).toEqual([204, '*', null])
})

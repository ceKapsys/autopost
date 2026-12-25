import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Backend } from '../functions/_shared/backend'
import { mockPlatform } from '../functions/_shared/mock'
import type { Job, Platform } from '../functions/_shared/platform'
import { runWorker } from '../functions/_shared/worker'
import { as, type Db, openDb, OWNER } from './db'

let db: Db, backend: Backend, deleted: string[]
let brand: string, fb: string, ig: string, photo: string

beforeAll(async () => { db = await openDb() }, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.q('begin')
  await db.q(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'owner.test@example.test', now())`, [OWNER])
  await db.q(`insert into private.allowed_emails values ('owner.test@example.test')`)
  // Worker calls run exactly as the real API runs them: as the service role.
  deleted = []
  backend = {
    rpc: async (fn, args = {}) => {
      const names = Object.keys(args)
      const rows = await as(db, 'service',
        `select * from ${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) r`, Object.values(args))
      return (fn === 'claim_expired_media' ? rows.map(r => r.r) : rows[0].r) as any
    },
    deleteFiles: async p => { deleted.push(...p) },
    mediaUrl: p => `https://files.example.test/${p}`,
  }
  brand = (await as(db, 'human', `insert into brands (name) values ('Test') returning id`))[0].id
  fb = (await as(db, 'human', `select add_test_account($1, 'facebook') id`, [brand]))[0].id
  ig = (await as(db, 'human', `select add_test_account($1, 'instagram') id`, [brand]))[0].id
  photo = await addPhoto(1080, 1080)
})
afterEach(async () => { await db.q('rollback') })

async function addPhoto(width: number, height: number): Promise<string> {
  return (await as(db, 'human', `insert into media (brand_id, storage_path, mime_type, size_bytes, width, height)
    values ($1, gen_random_uuid() || '/' || gen_random_uuid() || '.jpg', 'image/jpeg', 1000, $2, $3) returning id`,
    [brand, width, height]))[0].id
}

const save = async (post: Record<string, unknown>) => (await as(db, 'human', 'select save_post($1::jsonb) id',
  [JSON.stringify({ brand_id: brand, title: '', base_text: '', link_url: null, media_ids: [], targets: [], ...post })]))[0].id as string

/** An approved post that is due now. */
async function due(text = 'Hello', account = fb, media_ids: string[] = []): Promise<string> {
  const post = await save({
    base_text: text, media_ids, action: 'approve',
    targets: [{ account_id: account, final_text: text, scheduled_at: new Date().toISOString() }],
  })
  const id = (await db.q('select id from post_targets where post_id = $1', [post]))[0].id
  // now() stands still inside a test's transaction, so move the time back a little.
  await db.q(`alter table post_targets disable trigger guard`)
  await db.q(`update post_targets set scheduled_at = now() - interval '1 second' where id = $1`, [id])
  await db.q(`alter table post_targets enable trigger guard`)
  return id
}
const get = async (id: string) => (await db.q('select * from post_targets where id = $1', [id]))[0]
const sent = async (id: string) => (await db.q('select * from private.mock_posts where target_id = $1', [id])).length
const wait = (id: string) => db.q(`update post_targets set next_attempt_at = now() where id = $1 and next_attempt_at is not null`, [id])
const work = (platform: Platform = mockPlatform(backend)) => runWorker(backend, () => platform)
const ok = (over: Partial<Platform> = {}): Platform => ({ ...mockPlatform(backend), ...over })

describe('publishing', () => {
  it('publishes an approved post that is due, once, however often the worker runs', async () => {
    const id = await due()
    expect(await work()).toEqual({ published: 1 })
    expect(await work()).toEqual({})
    await work()
    expect(await get(id)).toMatchObject({ status: 'published', last_error: null })
    expect((await get(id)).platform_post_id).toBeTruthy()
    expect(await sent(id)).toBe(1)
  })

  it.each(['draft', 'submit'])('never publishes after only "%s"', async action => {
    await save({ base_text: 'x', action, targets: [{ account_id: fb, final_text: 'x', scheduled_at: new Date().toISOString() }] })
    expect(await work()).toEqual({})
    expect(await db.q('select * from private.mock_posts')).toEqual([])
  })

  it('waits until the planned time', async () => {
    await save({ action: 'approve', targets: [{ account_id: fb, final_text: 'x', scheduled_at: new Date(Date.now() + 3600e3).toISOString() }] })
    expect(await work()).toEqual({})
  })

  it('finishes slow media over several runs instead of waiting', async () => {
    const id = await due('Hi', ig, [photo])
    expect(await work()).toEqual({ publishing: 1 })
    expect(await work()).toEqual({})
    await wait(id)
    expect(await work()).toEqual({ published: 1 })
    expect(await sent(id)).toBe(1)
  })

  it('gives up on media that is never ready', async () => {
    const id = await due('Hi', ig, [photo])
    const slow = ok({ prepare: async () => ({ ready: false, containerId: 'c', retryInSeconds: 20 }) })
    await work(slow)
    await db.q(`update post_targets set container_created_at = now() - interval '2 hours' where id = $1`, [id])
    await wait(id)
    await work(slow)
    expect(await get(id)).toMatchObject({ status: 'failed' })
  })

  it('passes media in order', async () => {
    const [a, b] = [await addPhoto(100, 100), await addPhoto(100, 100)]
    await due('Hi', fb, [b, photo, a])
    let seen: string[] = []
    await work(ok({ publish: async (j: Job) => { seen = j.media.map(m => m.path); return { postId: 'p' } } }))
    const paths = await db.q('select id, storage_path from media')
    expect(seen).toEqual([b, photo, a].map(id => paths.find(p => p.id === id)!.storage_path))
  })
})

describe('failures', () => {
  it('retries a clear temporary failure three times, waiting longer each time', async () => {
    const id = await due('[mock:temporary]')
    const waits: number[] = []
    for (let i = 0; i < 3; i++) {
      await work()
      waits.push((await db.q('select extract(epoch from next_attempt_at - now())::int s from post_targets where id = $1', [id]))[0].s)
      expect(await work()).toEqual({})
      await wait(id)
    }
    expect(waits).toEqual([120, 600, 1800])
    expect((await get(id)).status).toBe('publishing')
    await work()
    expect(await get(id)).toMatchObject({ status: 'failed', attempts: 3, last_error: 'Test platform: try again later.' })
    expect(await sent(id)).toBe(0)
  })

  it('does not retry a permanent refusal', async () => {
    const id = await due('[mock:permanent]')
    await work()
    expect((await get(id)).status).toBe('failed')
  })

  it('finds a post whose answer was lost, without sending it again', async () => {
    const id = await due('[mock:lost]')
    await work()
    expect((await get(id)).status).toBe('needs_check')
    await wait(id); await work()
    expect((await get(id)).status).toBe('published')
    expect(await sent(id)).toBe(1)
  })

  it('leaves an unknown outcome to a person, and never resends it by itself', async () => {
    const id = await due('[mock:silent]')
    for (let i = 0; i < 8; i++) { await work(); await wait(id) }
    expect(await get(id)).toMatchObject({ status: 'needs_check', checks: 4, next_attempt_at: null })
    expect(await sent(id)).toBe(0)
    await as(db, 'human', 'select resolve_check($1, false)', [id])
    await wait(id); await work()
    expect((await get(id)).status).toBe('failed')
  })

  it.each(['claude', 'service', 'anon'] as const)('does not let %s settle an unknown outcome through the dashboard action', async who => {
    const id = await due('[mock:silent]')
    await work()
    await expect(as(db, who, 'select resolve_check($1, false)', [id])).rejects.toThrow()
  })

  it('treats a worker that died mid-publish as unknown, not as a retry', async () => {
    const id = await due()
    const job = await backend.rpc<Job>('claim_publish')
    expect(await backend.rpc('begin_submit', { p_target: id, p_token: job.token })).toBe(true)
    await backend.rpc('mock_publish', { p_target: id, p_body: 'Hello' }) // it went out, then the worker died
    expect(await work()).toEqual({})
    await wait(id); await work()
    expect((await get(id)).status).toBe('published')
    expect(await sent(id)).toBe(1)
  })

  it('takes over safely from a worker that died before publishing', async () => {
    const id = await due()
    const old = await backend.rpc<Job>('claim_publish')
    await wait(id)
    expect(await work()).toEqual({ published: 1 })
    // The first worker wakes up late: it may neither publish nor overwrite the result.
    expect(await backend.rpc('begin_submit', { p_target: id, p_token: old.token })).toBe(false)
    expect(await backend.rpc('finish_publish', { p_target: id, p_token: old.token, p_outcome: 'permanent' })).toBe('stale')
    expect((await get(id)).status).toBe('published')
  })

  it('shuts out a slow worker while its replacement is still working', async () => {
    const id = await due()
    const slow = await backend.rpc<Job>('claim_publish')
    await wait(id)
    const fresh = await backend.rpc<Job>('claim_publish')
    expect(await backend.rpc('begin_submit', { p_target: id, p_token: slow.token })).toBe(false)
    expect(await backend.rpc('finish_publish', { p_target: id, p_token: slow.token, p_outcome: 'temporary', p_error: 'x' })).toBe('stale')
    expect(await backend.rpc('begin_submit', { p_target: id, p_token: fresh.token })).toBe(true)
  })

  it('allows the irreversible step only once per claim', async () => {
    const id = await due()
    const job = await backend.rpc<Job>('claim_publish')
    const go = () => backend.rpc('begin_submit', { p_target: id, p_token: job.token })
    expect(await go()).toBe(true)
    expect(await go()).toBe(false)
  })

  it('does not show unexpected error details', async () => {
    const id = await due()
    await work(ok({ prepare: async () => { throw new Error('https://x/?access_token=SECRET') } }))
    expect(JSON.stringify(await get(id))).not.toContain('SECRET')
    await wait(id)
    await work(ok({ publish: async () => { throw new Error('https://x/?access_token=SECRET') } }))
    expect((await get(id)).status).toBe('needs_check')
    expect(JSON.stringify(await db.q('select * from audit_log'))).not.toContain('SECRET')
  })
})

describe('last-minute checks', () => {
  it.each([
    ['everything is paused', () => as(db, 'human', 'update app_settings set paused = true')],
    ['the brand is paused', () => as(db, 'human', 'update brands set automation_paused = true')],
    ['the account needs reconnecting', () => as(db, 'service', `update accounts set status = 'needs_reconnect'`)],
    ['the token has expired', () => as(db, 'service', `update accounts set token_expires_at = now() - interval '1 minute'`)],
  ])('does not publish when %s, even mid-way', async (_n, stop) => {
    const id = await due()
    const result = await work(ok({ prepare: async () => { await stop(); return { ready: true } } }))
    expect(result).toEqual({ stopped: 1 })
    await wait(id)
    expect(await work()).toEqual({})
    expect(await sent(id)).toBe(0)
  })

  it('carries on after a pause ends', async () => {
    const id = await due()
    await as(db, 'human', 'update app_settings set paused = true')
    expect(await work()).toEqual({})
    await as(db, 'human', 'update app_settings set paused = false')
    await work()
    expect(await sent(id)).toBe(1)
  })

  it('stops at 50 Instagram posts in 24 hours', async () => {
    const id = await due('Hi', ig, [photo])
    await db.q(`alter table post_targets disable trigger user`)
    await db.q(`insert into posts (id, brand_id) select gen_random_uuid(), $1 from generate_series(1, 50)`, [brand])
    await db.q(`insert into post_targets (post_id, account_id, status, scheduled_at, approved_by, approved_at, published_at)
      select id, $1, 'published', now(), $2, now(), now() - interval '1 hour' from posts p
      where not exists (select 1 from post_targets where post_id = p.id)`, [ig, OWNER])
    await db.q(`alter table post_targets enable trigger user`)
    expect(await work()).toEqual({})
    await db.q(`update post_targets set published_at = now() - interval '25 hours' where id =
      (select id from post_targets where status = 'published' limit 1)`)
    expect(await work()).toEqual({ publishing: 1 })
    expect((await get(id)).status).toBe('publishing')
  })
})

describe('saving from the composer', () => {
  const at = () => new Date(Date.now() + 86400e3).toISOString()

  it.each(['claude', 'service', 'stranger', 'anon'] as const)('is refused for %s', async who => {
    await expect(as(db, who, 'select save_post($1::jsonb)', [JSON.stringify({ brand_id: brand, media_ids: [], targets: [] })])).rejects.toThrow()
  })

  it('keeps the approval when nothing changed, and drops it when something did', async () => {
    const post = { base_text: 'a', targets: [{ account_id: fb, final_text: 'a', scheduled_at: at() }] }
    const id = await save({ ...post, action: 'approve' })
    const status = async () => (await db.q('select status from posts where id = $1', [id]))[0].status
    await save({ ...post, id, action: 'draft' })
    expect(await status()).toBe('approved')
    await save({ ...post, id, action: 'draft', media_ids: [photo] })
    expect(await status()).toBe('pending_approval')
  })

  it('cancels a removed account and restores it when added back', async () => {
    const targets = [fb, ig].map(account_id => ({ account_id, final_text: 'a', scheduled_at: at() }))
    const id = await save({ targets, media_ids: [photo], action: 'approve' })
    const list = async () => (await db.q(`select status from post_targets where post_id = $1 order by account_id = $2`, [id, ig])).map(r => r.status)
    await save({ id, targets: [targets[0]], media_ids: [photo], action: 'draft' })
    expect(await list()).toEqual(['approved', 'cancelled'])
    await save({ id, targets, media_ids: [photo], action: 'draft' })
    expect(await list()).toEqual(['approved', 'draft'])
  })

  it('refuses to change media once part of the post is published', async () => {
    const id = await save({ targets: [{ account_id: fb, final_text: 'a', scheduled_at: new Date().toISOString() }], action: 'approve' })
    await db.q(`alter table post_targets disable trigger guard`)
    await db.q(`update post_targets set status = 'published' where post_id = $1`, [id])
    await db.q(`alter table post_targets enable trigger guard`)
    await expect(save({ id, media_ids: [photo] })).rejects.toThrow(/already published/)
  })

  it.each([
    ['Instagram without media', () => ({ account: ig, text: 'a', media: [] as string[] }), /needs a photo/],
    ['a long Instagram caption', () => ({ account: ig, text: 'a'.repeat(2201), media: [photo] }), /2,200/],
    ['31 hashtags', () => ({ account: ig, text: '#a '.repeat(31), media: [photo] }), /30 hashtags/],
    ['text with a fact still to confirm', () => ({ account: fb, text: 'Open until [confirm] pm', media: [] }), /CONFIRM/],
    ['an empty Facebook post', () => ({ account: fb, text: ' ', media: [] }), /Add text/],
  ])('refuses to approve %s', async (_n, make, message) => {
    const { account, text, media } = make()
    await expect(save({ media_ids: media, action: 'approve', targets: [{ account_id: account, final_text: text, scheduled_at: at() }] })).rejects.toThrow(message)
  })

  it('refuses photo shapes Instagram rejects, but allows them on Facebook', async () => {
    const tall = await addPhoto(900, 1200)
    const post = (account_id: string) => save({ media_ids: [tall], action: 'approve', targets: [{ account_id, final_text: '', scheduled_at: at() }] })
    await expect(post(ig)).rejects.toThrow(/too tall/)
    await post(fb)
  })

  it('refuses a time that has passed', async () => {
    await expect(save({ action: 'approve', targets: [{ account_id: fb, final_text: 'a', scheduled_at: new Date(Date.now() - 600e3).toISOString() }] })).rejects.toThrow(/has passed/)
  })
})

describe('schedule slots', () => {
  it('offers the next free times in the brand timezone and skips taken ones', async () => {
    const free = async () => (await as(db, 'human', 'select free_slots($1, 14) at', [fb])).map(r => new Date(r.at))
    const slots = await free()
    expect(slots.length).toBeGreaterThanOrEqual(5)
    for (const s of slots) {
      expect(s.toISOString()).toMatch(/T14:10:00/) // 8:10 pm in Dhaka
      expect([0, 2, 4]).toContain(s.getUTCDay())
    }
    await save({ targets: [{ account_id: fb, final_text: 'a', scheduled_at: slots[1] }] })
    expect((await free()).map(Number)).toEqual(slots.filter((_, i) => i !== 1).map(Number))
  })

  it('keeps the local time across a clock change', async () => {
    await as(db, 'human', `update brands set timezone = 'America/New_York'`)
    const rows = await as(db, 'human', `select distinct to_char(s at time zone 'America/New_York', 'HH24:MI') t from free_slots($1, 60) s`, [fb])
    expect(rows).toEqual([{ t: '20:10' }])
  })
})

describe('media clean-up', () => {
  /** In how many days the file goes. Null means never. */
  const expiry = async () => (await db.q(`select extract(epoch from delete_after - now()) / 86400 d from media where id = $1`, [photo]))[0].d
    ?.toString().replace(/\.0+$/, '') ?? null
  const expire = () => db.q('update media set delete_after = now() where id = $1', [photo])

  it('deletes files a day after every version is published, and not before', async () => {
    expect(await expiry()).toBe('7')
    await due('Hi', fb, [photo])
    expect(await expiry()).toBeNull()
    await work()
    expect(await expiry()).toBe('1')
    expect(await work()).toEqual({})
    await expire()
    expect((await db.q('select private.has_work() w'))[0].w).toBe(true)
    expect(await work()).toEqual({ files_deleted: 1 })
    expect(deleted).toHaveLength(1)
    expect(await work()).toEqual({})
    expect((await db.q('select private.has_work() w'))[0].w).toBe(false)
  })

  it('keeps files for as long as a post is not published, whatever happens to it', async () => {
    const id = await due('Hi', fb, [photo])
    const set = async (status: string) => {
      await db.q('alter table post_targets disable trigger guard')
      await db.q(`update post_targets set status = $2, approved_by = $3, approved_at = now() where id = $1`, [id, status, OWNER])
      await db.q('alter table post_targets enable trigger guard')
    }
    for (const status of ['draft', 'pending_approval', 'approved', 'publishing', 'failed', 'needs_check']) {
      await set(status)
      expect(await expiry(), status).toBeNull()
    }
    await set('cancelled')
    expect(await expiry()).toBe('7')
  })

  it('keeps files while one version is out and another still waits', async () => {
    const post = await save({ base_text: 'x', media_ids: [photo], action: 'submit', targets: [fb, ig].map(account_id =>
      ({ account_id, final_text: 'x', scheduled_at: new Date(Date.now() + 3e6).toISOString() })) })
    await db.q('alter table post_targets disable trigger guard')
    await db.q(`update post_targets set status = 'published', approved_by = $3, approved_at = now(), published_at = now() - interval '30 days' where post_id = $1 and account_id = $2`, [post, fb, OWNER])
    expect(await expiry()).toBeNull()
    await db.q(`update post_targets set status = 'published', approved_by = $2, approved_at = now(), published_at = now() where post_id = $1`, [post, OWNER])
    await db.q('alter table post_targets enable trigger guard')
    expect(await expiry()).toBe('1')
  })

  it('clears what Claude sent, once it is converted or too old', async () => {
    const post = await save({ base_text: 'x', targets: [{ account_id: fb, final_text: 'x', scheduled_at: null }] })
    const add = async (used: boolean, hours: number) => (await db.q(`insert into private.uploads (post_id, inbox_path, used_at, created_at)
      values ($1, gen_random_uuid(), case when $2 then now() end, now() - make_interval(hours => $3)) returning *`, [post, used, hours]))[0]
    const used = await add(true, 0), old = await add(false, 4), open = await add(false, 2)
    await db.q(`insert into storage.objects (bucket_id, name) values ('media', $1), ('media', $2)`, [`${old.media_path}.jpg`, `${used.media_path}.jpg`])
    const gone: string[] = []
    backend.deleteFiles = async (p, bucket = 'media') => { gone.push(...p.map(x => `${bucket}/${x}`)) }
    expect(await work()).toEqual({ uploads_cleared: 2 })
    expect(gone.sort()).toEqual([`inbox/${used.inbox_path}`, `inbox/${old.inbox_path}`, `media/${old.media_path}.jpg`].sort())
    const left = await db.q('select id, inbox_path from private.uploads where post_id = $1', [post])
    expect(left).toHaveLength(2)
    expect(left).toContainEqual({ id: used.id, inbox_path: null })
    expect(left).toContainEqual({ id: open.id, inbox_path: open.inbox_path })
    expect(await work()).toEqual({})
  })

  it('keeps media that another post still needs', async () => {
    await due('one', fb, [photo])
    await save({ media_ids: [photo], targets: [{ account_id: fb, final_text: 'two', scheduled_at: null }] })
    await work()
    expect(await expiry()).toBeNull()
  })

  it('tries again when deleting a file fails, and will not reuse it meanwhile', async () => {
    await expire()
    backend.deleteFiles = async () => { throw new Error('storage down') }
    await expect(work()).rejects.toThrow('storage down')
    await expect(save({ media_ids: [photo] })).rejects.toThrow(/was deleted/)
    await db.q(`update media set removed_at = now() - interval '2 hours'`)
    backend.deleteFiles = async p => { deleted.push(...p) }
    expect(await work()).toEqual({ files_deleted: 1 })
  })
})

describe('worker access', () => {
  it('keeps every worker step away from the browser and Claude', async () => {
    const fns = ['claim_publish()', 'claim_check()', 'begin_submit(gen_random_uuid(), gen_random_uuid())',
      `finish_publish(gen_random_uuid(), gen_random_uuid(), 'published')`, `mock_publish(gen_random_uuid(), 'x')`,
      'claim_expired_media()', 'list_old_uploads()', `uploads_deleted('{}')`, `check_worker_secret('x')`]
    for (const who of ['human', 'claude', 'anon'] as const) {
      for (const f of fns) await expect(as(db, who, `select ${f}`), `${who} ${f}`).rejects.toThrow(/permission denied/)
    }
  })

  it('accepts only the real timer secret', async () => {
    const [{ s }] = await db.q(`select decrypted_secret s from vault.decrypted_secrets where name = 'worker_secret'`)
    expect(s).toMatch(/^[0-9a-f]{64}$/)
    expect(await backend.rpc('check_worker_secret', { p_secret: s })).toBe(true)
    expect(await backend.rpc('check_worker_secret', { p_secret: 'wrong' })).toBe(false)
  })
})

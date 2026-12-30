// The real adapters and the real database rules, against stand-ins for Meta, LinkedIn and Google.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { platforms } from '../functions/_shared/accounts'
import type { Backend } from '../functions/_shared/backend'
import { runReplies, runSync } from '../functions/_shared/comments'
import { littleText } from '../functions/_shared/linkedin'
import { runWorker } from '../functions/_shared/worker'
import { youtubeParts } from '../functions/_shared/youtube'
import { type Actor, as, type Db, openDb, OWNER, type Row } from './db'
import { APP, fakePlatforms, GOOGLE_APP, googleError, IG, metaError, PAGE, TOKENS } from './fake'

let db: Db, fake: ReturnType<typeof fakePlatforms>, backend: Backend, real: ReturnType<typeof platforms>
let brand: string, fb: string, ig: string, li: string, yt: string
let logged: string[]

const call = async (who: Actor, fn: string, args: Record<string, unknown> = {}) => {
  const names = Object.keys(args)
  const rows = await as(db, who, `select * from ${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`,
    Object.values(args).map(v => Array.isArray(v) ? JSON.stringify(v) : v))
  return fn === 'claim_expired_media' ? rows.map(r => r.r) : rows[0]?.r
}

beforeAll(async () => { db = await openDb() }, 60_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  logged = []
  for (const k of ['log', 'error', 'warn'] as const) vi.spyOn(console, k).mockImplementation((...a) => { logged.push(a.join(' ')) })
  await db.q('begin')
  await db.q(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'owner.test@example.test', now())`, [OWNER])
  await db.q(`insert into private.allowed_emails values ('owner.test@example.test')`)
  fake = fakePlatforms()
  backend = { rpc: call.bind(null, 'service') as Backend['rpc'], deleteFiles: async () => {}, mediaUrl: async p => `https://files.example.test/${p}` }
  real = platforms(backend, { meta: APP.secret, google: GOOGLE_APP }, fake.fetcher)
  brand = (await as(db, 'human', `insert into brands (name) values ('Test') returning id`))[0].id
  const add = async (platform: string, id: string, token: string, expires: string | null = null) => {
    const a = (await as(db, 'service', `insert into accounts (brand_id, platform, platform_id, name) values ($1, $2, $3, $4) returning id`, [brand, platform, id, platform]))[0].id
    await call('service', 'set_account_token', { p_account: a, p_token: token, p_expires_at: expires })
    return a as string
  }
  fb = await add('facebook', PAGE, TOKENS.page)
  ig = await add('instagram', IG, TOKENS.page)
  li = await add('linkedin', 'member-1', TOKENS.linkedin, '2027-06-01')
  yt = await add('youtube', 'UC1', TOKENS.google)
})
afterEach(async () => {
  // Whatever happened in a test, no token may be left where anyone can read it.
  const seen = JSON.stringify([logged, await db.q('select * from post_targets'), await db.q('select * from reply_drafts'),
    await db.q('select * from comment_sync'), await db.q('select * from audit_log'), await db.q('select * from accounts')])
  await db.q('rollback')
  vi.restoreAllMocks()
  for (const secret of [...Object.values(TOKENS), APP.secret, GOOGLE_APP.secret]) expect(seen).not.toContain(secret)
})

const file = async (kind: 'jpg' | 'mp4' = 'jpg', alt = '') => (await as(db, 'human', `insert into media (brand_id, storage_path, mime_type, size_bytes, width, height, alt_text)
  values ($1, gen_random_uuid() || '/' || gen_random_uuid() || '.' || $2, $3, 1000, 1080, 1080, $4) returning id`,
  [brand, kind, kind === 'jpg' ? 'image/jpeg' : 'video/mp4', alt]))[0].id as string
/** An approved post that is due now. */
async function due(account: string, text = 'নতুন অফার', files: string[] = [], link_url: string | null = null) {
  const post = (await as(db, 'human', 'select save_post($1::jsonb) id', [JSON.stringify({ brand_id: brand, title: '', base_text: text, link_url,
    action: 'approve', targets: [{ account_id: account, final_text: text, scheduled_at: new Date().toISOString(),
      media: files.map(media_id => ({ media_id })) }] })]))[0].id
  const id = (await db.q('select id from post_targets where post_id = $1', [post]))[0].id as string
  await force(id, `scheduled_at = now() - interval '1 second'`)
  return id
}
const force = async (id: string, change: string) => {
  await db.q('alter table post_targets disable trigger user')
  await db.q(`update post_targets set ${change} where id = $1`, [id])
  await db.q('alter table post_targets enable trigger user')
}
const get = async (id: string) => (await db.q('select * from post_targets where id = $1', [id]))[0]
const next = (id: string) => force(id, `next_attempt_at = now()`)
const work = () => runWorker(backend, real.posts)
const press = async (id: string) => call('human', 'post_now', { p_target: id, p_revision: (await get(id)).revision })
const asked = (method: string, path: string) => fake.calls.filter(c => c.method === method && c.path.endsWith(path))
/** What a platform does to a token when the owner changes their password or removes the app. */
const breakTokens = (to: string) => db.q('select vault.update_secret(vault_secret_id, $1) from private.account_tokens', [to])
const account = async (id: string) => (await db.q('select status from accounts where id = $1', [id]))[0].status

describe('files for the platforms', () => {
  it.each(['facebook', 'instagram', 'linkedin', 'youtube'] as const)('that storage cannot give a link to are tried again later, and nothing goes out: %s', async where => {
    const id = await due({ facebook: fb, instagram: ig, linkedin: li, youtube: yt }[where], 'Hi', [await file(where === 'facebook' || where === 'youtube' ? 'mp4' : 'jpg')])
    if (where === 'linkedin') await press(id)
    backend.mediaUrl = async () => { throw new Error('down') }
    await work()
    expect(await get(id)).toMatchObject({ status: 'publishing', submit_started_at: null, attempts: 1 })
    expect(fake.calls.filter(c => c.method === 'POST')).toEqual([])
  })
})

describe('Facebook', () => {
  it('publishes text with a link, once', async () => {
    const id = await due(fb, 'দেখুন', [], 'https://shop.example.test/a?b=1')
    expect(await work()).toEqual({ published: 1 })
    await work()
    expect(fake.state.posts).toHaveLength(1)
    expect(asked('POST', '/feed')[0].params).toMatchObject({ message: 'দেখুন', link: 'https://shop.example.test/a?b=1' })
    expect(await get(id)).toMatchObject({ status: 'published', platform_post_id: fake.state.posts[0].id })
  })

  it('uploads photos unseen first, then publishes them as one post in the right order', async () => {
    const id = await due(fb, 'Album', [await file('jpg', 'A red dress'), await file()])
    await work()
    const { params } = asked('POST', '/feed')[0]
    const shown = [0, 1].map(i => fake.state.photos.get(JSON.parse(params[`attached_media[${i}]`]).media_fbid)!)
    expect(shown.map(p => p.alt_text_custom)).toEqual(['A red dress', undefined]) // sent together, so they may arrive in any order
    expect(fake.state.photos.size).toBe(2)
    expect((await get(id)).status).toBe('published')
  })

  it('publishes a video, and keeps the ID of the post around it', async () => {
    const id = await due(fb, 'Video', [await file('mp4')])
    await work()
    expect(asked('POST', '/videos')[0].params).toMatchObject({ description: 'Video', file_url: expect.stringMatching(/\.mp4$/) })
    expect((await get(id)).platform_post_id).toBe(fake.state.posts[0].id)
  })

  it('looks for the post when the answer got lost, and does not post again', async () => {
    const id = await due(fb, 'Lost  answer\n')
    fake.state.posts.push({ id: 'old', message: 'Lost answer', created_time: '2020-01-01T00:00:00+0000' })
    fake.state.after = c => c.path.endsWith('/feed') ? new Error(`socket closed ${TOKENS.page}`) : undefined
    expect(await work()).toEqual({ needs_check: 1 })
    await next(id)
    expect(await work()).toEqual({ checked_published: 1 })
    expect(await get(id)).toMatchObject({ status: 'published', platform_post_id: fake.state.posts[0].id })
    expect(asked('POST', '/feed')).toHaveLength(1)
  })

  it.each([
    ['a duplicate', metaError(506, { message: 'Duplicate status message' }), 'failed', /Duplicate/],
    ['too many calls', metaError(4), 'publishing', /slow down/],
    ['an error of its own', metaError(2, { is_transient: true }, 500), 'needs_check', /No clear answer/],
    ['an answer that is not JSON', new Response('<html>', { status: 502 }), 'needs_check', /No clear answer/],
    ['a missing permission', metaError(200), 'failed', /allow every permission/],
  ])('handles %s', async (_, answer, status, message) => {
    const id = await due(fb)
    fake.state.before = c => c.path.endsWith('/feed') ? answer.clone() : undefined
    await work()
    expect(await get(id)).toMatchObject({ status, last_error: expect.stringMatching(message) })
    expect(await account(fb)).toBe('active')
  })

  it('stops using an account whose connection ended, and says what to do', async () => {
    const ids = [await due(fb), await due(fb, 'Second')]
    await breakTokens('EAAB-REVOKED')
    await work()
    const [tried, untouched] = (await Promise.all(ids.map(get))).sort((x, y) => y.status.localeCompare(x.status)) // either may be first
    expect(tried).toMatchObject({ status: 'failed', last_error: expect.stringMatching(/Connect the account again/) })
    expect(untouched.status).toBe('approved')
    expect(await account(fb)).toBe('needs_reconnect')
    expect(await work()).toEqual({})
  })
})

describe('Instagram', () => {
  const finish = (status = 'FINISHED') => { for (const c of fake.state.containers.values()) if (c.status === 'IN_PROGRESS') c.status = status }

  it('waits until Instagram has processed the photo, then publishes once', async () => {
    const id = await due(ig, 'Caption', [await file('jpg', 'A shop')])
    expect(await work()).toEqual({ publishing: 1 })
    expect(asked('POST', `${IG}/media`)[0].params).toMatchObject({ caption: 'Caption', alt_text: 'A shop', image_url: expect.any(String) })
    await next(id); await work()
    expect(fake.state.igMedia).toEqual([])
    finish()
    await next(id); await work(); await next(id); await work()
    expect(fake.state.igMedia).toHaveLength(1)
    expect(await get(id)).toMatchObject({ status: 'published', platform_post_id: fake.state.igMedia[0].id })
  })

  it('publishes a video as a reel', async () => {
    await due(ig, 'Reel', [await file('mp4')])
    await work()
    expect(asked('POST', `${IG}/media`)[0].params).toMatchObject({ media_type: 'REELS', caption: 'Reel' })
  })

  it('makes an album from its parts, in order', async () => {
    const id = await due(ig, 'Album', [await file(), await file('mp4'), await file()])
    await work()
    finish(); await next(id); await work()
    const { children, ...album } = asked('POST', `${IG}/media`)[3].params
    expect(album).toMatchObject({ media_type: 'CAROUSEL', caption: 'Album' })
    expect(children.split(',').map(c => fake.state.containers.get(c)!.params).map(p => [p.is_carousel_item, p.media_type, p.caption]))
      .toEqual([['true', undefined, undefined], ['true', 'VIDEO', undefined], ['true', undefined, undefined]])
    finish(); await next(id); await work()
    expect(fake.state.igMedia).toHaveLength(1)
    expect((await get(id)).status).toBe('published')
  })

  it('says why Instagram could not use a file', async () => {
    const id = await due(ig, 'x', [await file()])
    await work(); finish('ERROR'); await next(id); await work()
    expect(await get(id)).toMatchObject({ status: 'failed', last_error: expect.stringMatching(/could not use.*details/) })
  })

  it('uploads again when the first upload is too old to use', async () => {
    const id = await due(ig, 'x', [await file()])
    await work()
    await force(id, `next_attempt_at = now(), container_created_at = now() - interval '21 hours'`)
    await work()
    expect(await get(id)).toMatchObject({ status: 'publishing', platform_container_id: 'container-2' })
  })

  it('finds a post whose answer got lost, even with a changed caption', async () => {
    const id = await due(ig, 'x', [await file()])
    await work(); finish()
    fake.state.after = c => c.path.endsWith('/media_publish') ? new Error('gone') : undefined
    await next(id); await work()
    expect((await get(id)).status).toBe('needs_check')
    fake.state.igMedia[0].caption = 'changed'
    await next(id); await work()
    expect(await get(id)).toMatchObject({ status: 'published', platform_post_id: fake.state.igMedia[0].id })
    expect(asked('POST', '/media_publish')).toHaveLength(1)
  })
})

describe('YouTube', () => {
  const video = () => [...fake.state.videos.values()][0]
  const processed = (status: Record<string, string> = { uploadStatus: 'processed' }) => Object.assign(video().status, status)
  /** Sends the file and lets YouTube finish with it. */
  const uploaded = async (text = 'নতুন কালেকশন') => {
    const id = await due(yt, text, [await file('mp4')])
    expect(await work()).toEqual({ publishing: 1 })
    return id
  }

  it('sends the video as private, and makes it public only once YouTube is ready with it', async () => {
    const id = await uploaded('নতুন কালেকশন\n\nঈদের জন্য #eid\nhttps://example.com')
    expect(video()).toEqual({ bytes: 9 * 1024 * 1024, snippet: { title: 'নতুন কালেকশন', description: 'ঈদের জন্য #eid\nhttps://example.com' },
      status: { privacyStatus: 'private', uploadStatus: 'uploaded' } })
    await next(id)
    expect(await work()).toEqual({ publishing: 1 })
    expect(video().status.privacyStatus).toBe('private')
    processed(); await next(id)
    expect(await work()).toEqual({ published: 1 })
    // Whatever the change leaves out is switched off by YouTube, so these have to be named.
    expect(video().status).toMatchObject({ privacyStatus: 'public', embeddable: true, publicStatsViewable: true })
    expect((await get(id)).platform_post_id).toBe([...fake.state.videos.keys()][0])
    expect(fake.state.videos.size).toBe(1)
  })

  it('stays private when everything is paused while YouTube works on it', async () => {
    const id = await uploaded()
    processed()
    await db.q('update app_settings set paused = true')
    await next(id); await work()
    expect(video().status.privacyStatus).toBe('private')
  })

  it('leaves the questions about children and AI to the channel owner', async () => {
    await uploaded()
    for (const c of fake.calls) expect(JSON.stringify(c.json)).not.toMatch(/MadeForKids|containsSynthetic/)
  })

  it('tries again when the answer is lost, and still makes one public video', async () => {
    const id = await uploaded()
    processed()
    fake.state.after = c => c.path === '/youtube/v3/videos' && c.method === 'PUT' ? new Error('gone') : undefined
    await next(id)
    expect(await work()).toEqual({ publishing: 1 })
    fake.state.after = () => undefined
    await next(id)
    await work()
    expect(await get(id)).toMatchObject({ status: 'published' })
    expect(fake.state.videos.size).toBe(1)
  })

  it('finds a video that was published just before the worker stopped', async () => {
    const id = await uploaded()
    processed({ uploadStatus: 'processed', privacyStatus: 'public' })
    await force(id, `status = 'needs_check', submit_started_at = now(), next_attempt_at = now()`)
    await work()
    expect(await get(id)).toMatchObject({ status: 'published', platform_post_id: [...fake.state.videos.keys()][0] })
  })

  it.each([
    [{ uploadStatus: 'rejected', rejectionReason: 'copyright' }, /a copyright claim/], [{ uploadStatus: 'failed', failureReason: 'codec' }, /video format/],
    [{ uploadStatus: 'deleted' }, /deleted/],
  ])('says why YouTube could not use the video: %j', async (status, why) => {
    const id = await uploaded()
    processed(status as Record<string, string>); await next(id); await work()
    expect(await get(id)).toMatchObject({ status: 'failed', last_error: expect.stringMatching(why) })
  })

  it('does not send a video twice that the owner deleted on YouTube', async () => {
    const id = await uploaded()
    fake.state.videos.clear(); await next(id); await work()
    expect(await get(id)).toMatchObject({ status: 'failed', last_error: expect.stringMatching(/no longer on YouTube/) })
    expect(fake.state.videos.size).toBe(0)
  })

  it('says so when YouTube keeps the video private', async () => {
    const id = await uploaded()
    processed(); await next(id)
    fake.state.before = c => c.method === 'PUT' && c.path === '/youtube/v3/videos' ? Response.json({ status: { privacyStatus: 'private' } }) : undefined
    await work()
    expect(await get(id)).toMatchObject({ status: 'failed', last_error: expect.stringMatching(/left the video private/) })
  })

  it.each(['https://www.googleapis.com.evil.test/x', 'https://evil.test/www.googleapis.com/', 'http://www.googleapis.com/x', ''])('sends the file and the token to no other server: %s', async location => {
    fake.state.before = c => c.path.startsWith('/upload/') ? new Response(null, { headers: { location } }) : undefined
    const id = await due(yt, 'x', [await file('mp4')])
    await work()
    expect(await get(id)).toMatchObject({ status: 'failed' })
    expect(fake.calls.filter(c => c.method === 'PUT')).toEqual([])
  })

  it('asks to connect again when Google ends the access', async () => {
    const id = await due(yt, 'x', [await file('mp4')])
    await breakTokens('1//REVOKED')
    await work()
    expect(await get(id)).toMatchObject({ status: 'failed', last_error: expect.stringMatching(/Connect it again/) })
    expect(await account(yt)).toBe('needs_reconnect')
  })

  it.each([
    [() => googleError(403, 'quotaExceeded'), 'publishing', /limit for today/], [() => googleError(400, 'uploadLimitExceeded'), 'publishing', /limit for today/],
    [() => googleError(503, 'backendError'), 'publishing', /problem of its own/],
    [() => googleError(400, 'invalidTitle', 'The title is not valid'), 'failed', /The title is not valid/],
  ])('sorts a refusal: %#', async (answer, status, said) => {
    fake.state.before = c => c.path.startsWith('/upload/') ? answer() : undefined
    const id = await due(yt, 'x', [await file('mp4')])
    await work()
    const t = await get(id)
    expect(t.last_error).toMatch(said)
    expect(t.status).toBe(status)
    expect(await account(yt)).toBe('active')
  })

  it.each([
    ['Title', { title: 'Title', description: '' }], ['\n  Title \r\n\r\n Text\nmore \n', { title: 'Title', description: 'Text\nmore' }],
    ['', { title: '', description: '' }],
  ])('splits %j into a title and a description', (text, parts) => expect(youtubeParts(text)).toEqual(parts))
})

describe('LinkedIn', () => {
  it('never goes out on its own, only after the owner presses Post now', async () => {
    const id = await due(li, 'Hello')
    expect(await work()).toEqual({})
    expect(await db.q('select private.has_work() w')).toEqual([{ w: false }])
    expect(fake.calls).toEqual([])
    await press(id)
    expect(await work()).toEqual({ published: 1 })
    await work()
    expect(fake.state.linkedin).toHaveLength(1)
    expect(fake.state.linkedin[0]).toMatchObject({ author: 'urn:li:person:member-1', commentary: 'Hello', visibility: 'PUBLIC', lifecycleState: 'PUBLISHED' })
    expect((await get(id)).platform_post_id).toMatch(/^urn:li:share:/)
  })

  it('cannot be pressed by anyone but the owner, for another version, or before approval', async () => {
    const id = await due(li)
    const args = { p_target: id, p_revision: (await get(id)).revision }
    for (const who of ['claude', 'service', 'stranger', 'anon', 'system'] as Actor[]) await expect(call(who, 'post_now', args), who).rejects.toThrow(/Not allowed|permission denied/)
    for (const who of ['service', 'system'] as Actor[]) {
      await expect(as(db, who, 'update post_targets set pressed_at = now() where id = $1', [id]), who).rejects.toThrow(/Only the owner/)
      await as(db, who, 'update post_targets set by_hand = false where id = $1', [id])
    }
    await expect(call('human', 'post_now', { ...args, p_revision: 99 })).rejects.toThrow(/Something changed/)
    expect(await work()).toEqual({})

    await press(id)
    await as(db, 'human', `update post_targets set final_text = 'Changed' where id = $1`, [id])
    expect(await get(id)).toMatchObject({ status: 'pending_approval', pressed_at: null })
    await expect(press(id)).rejects.toThrow(/Something changed/)
    await call('human', 'approve_targets', { items: [{ id, revision: (await get(id)).revision }] })
    expect(await work()).toEqual({})
  })

  it('forgets a press that could not be carried out within the hour', async () => {
    const id = await due(li)
    await press(id)
    await db.q(`update app_settings set paused = true`)
    expect(await work()).toEqual({})
    await expect(press(id)).rejects.toThrow(/paused/)
    await force(id, `pressed_at = now() - interval '61 minutes'`)
    await db.q(`update app_settings set paused = false`)
    expect(await work()).toEqual({})
  })

  it('uploads photos with their descriptions', async () => {
    const id = await due(li, 'Two', [await file('jpg', 'One (first)'), await file()])
    await press(id); await work(); await next(id); await work()
    expect(fake.state.uploads).toEqual([1000, 1000])
    expect(fake.state.linkedin[0].content.multiImage.images).toEqual([{ id: 'urn:li:image:I1', altText: 'One (first)' }, { id: 'urn:li:image:I2' }])
  })

  it('uploads a video in parts of 4 MB', async () => {
    const id = await due(li, 'Film', [await file('mp4')])
    await press(id); await work(); await next(id); await work()
    expect(fake.state.uploads).toEqual([4, 4, 1].map(mb => mb * 1024 * 1024))
    expect(fake.calls.find(c => c.params.action === 'finalizeUpload')!.json.finalizeUploadRequest).toMatchObject({ uploadToken: 'up', uploadedPartIds: ['etag-1', 'etag-2', 'etag-3'] })
    expect(fake.state.linkedin[0].content).toEqual({ media: { id: expect.stringMatching(/^urn:li:video:/) } })
  })

  it('keeps its token away from any other server', async () => {
    fake.state.before = c => c.params.action === 'initializeUpload' ? Response.json({ value: { uploadUrl: 'https://www.linkedin.com.evil.test/x', image: 'urn:li:image:X' } })
      : c.url.hostname.endsWith('evil.test') ? new Response(null, { status: 201 }) : undefined
    const id = await due(li, 'x', [await file()])
    await press(id); await work()
    expect(fake.calls.find(c => c.url.hostname.endsWith('evil.test'))!.headers.get('authorization')).toBeNull()
  })

  it('leaves an unclear outcome to the owner', async () => {
    const id = await due(li)
    await press(id)
    fake.state.after = c => c.path === '/rest/posts' ? new Error('gone') : undefined
    await work()
    for (let i = 0; i < 3; i++) { await next(id); await work() }
    expect(await get(id)).toMatchObject({ status: 'needs_check', last_error: expect.stringMatching(/could not confirm/) })
    expect(fake.state.linkedin).toHaveLength(1)
  })

  it('asks to connect again when the token no longer works', async () => {
    const id = await due(li)
    await press(id)
    await breakTokens('AQX-REVOKED')
    await work()
    expect(await get(id)).toMatchObject({ status: 'failed', last_error: expect.stringMatching(/Connect it again/) })
    expect(await account(li)).toBe('needs_reconnect')
  })

  it.each([
    ['100% (new) [offer] {x} a_b ~ <c> @me | *', '100% \\(new\\) \\[offer\\] \\{x\\} a\\_b \\~ \\<c\\> \\@me \\| \\*'],
    ['Try #offer_2027 and #ঈদের_অফার!', 'Try {hashtag|\\#|offer\\_2027} and {hashtag|\\#|ঈদের\\_অফার}!'],
    ['We are #1 in C#sharp', 'We are \\#1 in C\\#sharp'],
    ['https://x.test/a_(b)/#part #tag', 'https://x.test/a\\_\\(b\\)/\\#part {hashtag|\\#|tag}'],
    ['back\\slash', 'back\\\\slash'],
  ])('writes %s so that LinkedIn shows it unchanged', (text, sent) => expect(littleText(text)).toBe(sent))

  it.each([
    ['too long a text', 'x'.repeat(3001), [], /3,000/], ['nothing', ' ', [], /Add text/], ['a video and a photo', 'x', ['jpg', 'mp4'], /not both/],
  ] as [string, string, ('jpg' | 'mp4')[], RegExp][])('refuses to approve %s', async (_, text, kinds, message) => {
    await expect(due(li, text, await Promise.all(kinds.map(k => file(k))))).rejects.toThrow(message)
  })

  it('never lets Claude believe it was sent, but tells it what is waiting', async () => {
    await db.q('insert into auth.sessions (id, user_id) values ($1, $2)', ['00000000-0000-4000-8000-000000000003', OWNER])
    const id = await due(li, 'Waiting')
    const status = await call('claude', 'mcp_get_status')
    expect(status.waiting_for_post_now).toEqual([expect.objectContaining({ post_id: (await get(id)).post_id, platform: 'linkedin' })])
    await press(id)
    expect((await call('claude', 'mcp_get_status')).waiting_for_post_now).toEqual([])
  })
})

describe('comments', () => {
  const sync = () => runSync(backend, real.comments)
  const again = () => db.q('update comment_sync set claimed_at = null')
  const stored = (): Promise<Row[]> => db.q('select platform_comment_id id, parent_platform_comment_id parent, author_name, text, status from comments order by commented_at, platform_comment_id')
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const fbComment = (id: string, over = {}) => ({ id, message: `Text ${id}`, created_time: at(50), from: { id: `u-${id}`, name: 'রিনা' }, ...over })
  const replyTo = async (id: string, text = 'ধন্যবাদ') => {
    const c = (await db.q('select id from comments where platform_comment_id = $1', [id]))[0].id
    await call('human', 'save_reply', { p_comment: c, p_text: text, p_approve: true })
    return runReplies(backend, real.comments)
  }
  const draft = async () => (await db.q('select * from reply_drafts order by created_at desc'))[0]

  it('collects Facebook comments, and sees which the owner answered', async () => {
    await due(fb); await work()
    fake.state.comments = [fbComment('c1'), fbComment('c2'), fbComment('r1', { parent: { id: 'c2' }, from: { id: PAGE, name: 'Page' }, created_time: at(40) }),
      fbComment('c3', { from: undefined }), fbComment('hidden', { is_hidden: true })]
    expect(await sync()).toEqual({ accounts: 2, comments: 3, failed: 0 })
    expect(await stored()).toEqual([
      expect.objectContaining({ id: 'c1', author_name: 'রিনা', status: 'new' }), expect.objectContaining({ id: 'c2', status: 'replied' }),
      expect.objectContaining({ id: 'c3', author_name: '', status: 'new' })])
    expect((await db.q('select count(*)::int n from comments where post_target_id is not null'))[0].n).toBe(3)
  })

  it('never asks LinkedIn or YouTube, even when they are the only accounts', async () => {
    await db.q(`update accounts set status = 'disconnected' where platform not in ('linkedin', 'youtube')`)
    expect(await sync()).toEqual({ accounts: 0, comments: 0, failed: 0 })
    expect(fake.calls).toEqual([])
  })

  it('collects Instagram comments and replies, and leaves out our own', async () => {
    fake.state.igMedia = [{ id: 'm1', timestamp: at(60) }]
    fake.state.igComments = [{ id: 'i1', text: 'দাম কত?', timestamp: at(50), username: 'rina', from: { id: 'g1', username: 'rina' },
      replies: { data: [{ id: 'i2', text: 'Me too', timestamp: at(45), username: 'karim' }, { id: 'i3', text: 'Inbox', timestamp: at(44), username: 'my.shop' }] } }]
    await sync()
    expect(await stored()).toEqual([expect.objectContaining({ id: 'i1', parent: null, status: 'replied' }), expect.objectContaining({ id: 'i2', parent: 'i1', author_name: 'karim', status: 'new' })])
  })

  it('sends an approved reply once, on both platforms', async () => {
    fake.state.posts = [{ id: 'p', created_time: at(60) }]
    fake.state.comments = [fbComment('c1')]
    fake.state.igMedia = [{ id: 'm1', timestamp: at(60) }]
    fake.state.igComments = [{ id: 'i1', text: 'x', timestamp: at(50), username: 'rina', replies: { data: [{ id: 'i2', text: 'y', timestamp: at(45), username: 'karim' }] } }]
    await sync()
    expect(await replyTo('c1')).toEqual({ sent: 1 })
    expect(await replyTo('i2')).toEqual({ sent: 1 })
    expect(await runReplies(backend, real.comments)).toEqual({})
    // Instagram files an answer to a reply under the first comment.
    expect(fake.state.replies.map(r => r.under)).toEqual(['c1', 'i1'])

    // Seeing that answer again must not close the first comment, which nobody answered yet.
    fake.state.igComments[0].replies.data.push(fake.state.replies[1])
    await again(); await sync()
    expect((await stored()).map(c => [c.id, c.status])).toEqual(expect.arrayContaining([['i1', 'new'], ['i2', 'replied']]))
  })

  it.each([['facebook', 'c1'], ['instagram', 'i1']])('finds a lost reply on %s instead of sending it twice', async (_, id) => {
    fake.state.posts = [{ id: 'p', created_time: at(60) }]
    fake.state.comments = [fbComment('c1')]
    fake.state.igMedia = [{ id: 'm1', timestamp: at(60) }]
    fake.state.igComments = [{ id: 'i1', text: 'x', timestamp: at(50), username: 'rina' }]
    await sync()
    fake.state.after = c => c.method === 'POST' ? new Error('gone') : undefined
    expect(await replyTo(id)).toEqual({ needs_check: 1 })
    await db.q('update reply_drafts set next_attempt_at = now()')
    expect(await runReplies(backend, real.comments)).toEqual({ checked_sent: 1 })
    expect(fake.state.replies).toHaveLength(1)
    expect(await draft()).toMatchObject({ status: 'sent', platform_reply_id: fake.state.replies[0].id })
  })

  it('reports a dead connection once and stops', async () => {
    await breakTokens('EAAB-REVOKED')
    expect(await sync()).toEqual({ accounts: 0, comments: 0, failed: 2 })
    expect([await account(fb), await account(ig), await account(li)]).toEqual(['needs_reconnect', 'needs_reconnect', 'active'])
    await again()
    expect(await sync()).toEqual({ accounts: 0, comments: 0, failed: 0 })
  })

  it('deletes everything about one person when they ask, and does not collect it again', async () => {
    fake.state.posts = [{ id: 'p', created_time: at(60) }]
    const rina = { from: { id: 'u-rina', name: 'রিনা' } }
    fake.state.comments = [fbComment('c1', { ...rina, message: 'গোপন কথা' }), fbComment('c2', rina), fbComment('c3', { from: { id: 'u-karim', name: 'করিম' } })]
    await sync()
    await replyTo('c1', 'রিনা, ধন্যবাদ')
    const c1 = (await db.q(`select id from comments where platform_comment_id = 'c1'`))[0].id
    for (const who of ['claude', 'service', 'stranger', 'anon'] as Actor[]) await expect(call(who, 'forget_person', { p_comment: c1 }), who).rejects.toThrow(/Not allowed|permission denied/)
    expect(await call('human', 'forget_person', { p_comment: c1 })).toBe(2)
    const left = JSON.stringify([await db.q('select * from comments'), await db.q('select * from reply_drafts'), await db.q('select * from audit_log'), await db.q('select * from private.forgotten_comments')])
    expect(left).not.toMatch(/রিনা|গোপন|u-rina|"c1"/)
    expect(left).toContain('করিম')

    fake.state.comments.push(fbComment('c4', rina)) // written afterwards, so it is a new matter
    await again(); await sync()
    expect((await stored()).map(c => c.id).sort()).toEqual(['c3', 'c4'])
  })
})

// The real timer, function and database together, with several workers at once.
// Skipped unless a local stack is running; use `npm run test:stack`.
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { supabaseBackend } from '../functions/_shared/backend'
import { runReplies } from '../functions/_shared/comments'
import { mockComments, mockPlatform } from '../functions/_shared/mock'
import { runWorker } from '../functions/_shared/worker'

const { API_URL, SECRET_KEY, DB_URL } = process.env
const local = /^http:\/\/(127\.0\.0\.1|localhost):/.test(API_URL ?? '')

describe.skipIf(!local)('real timer and workers', () => {
  let db: pg.Client, user: string, brand: string, account: string
  const email = `owner-${randomUUID()}@example.test`
  const backend = supabaseBackend(API_URL!, SECRET_KEY!)
  const setUrl = (u: string | null) => db.query('update private.worker_settings set project_url = $1', [u])

  async function asOwner(work: () => Promise<unknown>) {
    await db.query('begin')
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', sub: user })])
    await db.query('set local role authenticated')
    await work()
    await db.query('commit')
  }
  /** Approves n posts due now, as the signed-in owner. */
  const due = (n: number, text = 'Hello') => asOwner(async () => {
    for (let i = 0; i < n; i++) {
      await db.query('select save_post($1::jsonb)', [JSON.stringify({
        brand_id: brand, base_text: text, media_ids: [], action: 'approve',
        targets: [{ account_id: account, final_text: `${text} ${i}`, scheduled_at: new Date().toISOString() }],
      })])
    }
  })
  const results = async (text: string) => (await db.query(
    `select t.status, (select count(*)::int from private.mock_posts m where m.target_id = t.id) sent
     from post_targets t where account_id = $1 and final_text like $2`, [account, `${text}%`])).rows

  beforeAll(async () => {
    db = new pg.Client(DB_URL)
    await db.connect()
    await setUrl(null)
    user = (await db.query(`insert into auth.users (id, email, email_confirmed_at)
      values (gen_random_uuid(), $1, now()) returning id`, [email])).rows[0].id
    await db.query('insert into private.allowed_emails values ($1)', [email])
    brand = (await db.query(`insert into brands (name) values ('Timer test') returning id`)).rows[0].id
    account = (await db.query(`insert into accounts (brand_id, platform, platform_id, name, is_test)
      values ($1, 'facebook', gen_random_uuid(), 'Test', true) returning id`, [brand])).rows[0].id
  }, 30_000)

  afterAll(async () => {
    if (!db) return
    await setUrl(null)
    await db.query('delete from private.mock_posts where target_id in (select id from post_targets where account_id = $1)', [account])
    await db.query('delete from posts where brand_id = $1', [brand])
    await db.query('delete from comments where account_id = $1', [account])
    await db.query('delete from accounts where id = $1', [account])
    await db.query('delete from faq_rules where brand_id = $1', [brand])
    await db.query('delete from brands where id = $1', [brand])
    await db.query('delete from auth.users where id = $1', [user])
    await db.query('delete from private.allowed_emails where email = $1', [email])
    await db.end()
  })

  it('publishes each post once with 8 workers racing', async () => {
    await due(40, 'Race')
    const runs = await Promise.all(Array.from({ length: 8 }, () => runWorker(backend, () => mockPlatform(backend))))
    const rows = await results('Race')
    expect(rows).toHaveLength(40)
    expect(rows.every(r => r.status === 'published' && r.sent === 1)).toBe(true)
    expect(runs.filter(r => r.published).length).toBeGreaterThan(1) // they really did share the work
  }, 60_000)

  it('sends each reply once with 8 workers racing', async () => {
    const found = Array.from({ length: 40 }, (_, i) => ({ id: `race-${i}`, post_id: 'p', author_id: `a${i}`, text: 'Hello', at: new Date().toISOString() }))
    await backend.rpc('store_comments', { p_account: account, p_comments: found })
    await asOwner(() => db.query(`select save_reply(id, 'Hi ' || platform_comment_id, true) from comments where account_id = $1`, [account]))
    const runs = await Promise.all(Array.from({ length: 8 }, () => runReplies(backend, () => mockComments(backend))))
    const { rows } = await db.query(`select d.status, count(m.id)::int sent from reply_drafts d join comments c on c.id = d.comment_id
      left join private.mock_comments m on m.parent_id = c.platform_comment_id and m.account_id = c.account_id
      where c.account_id = $1 group by d.id`, [account])
    expect(rows).toHaveLength(40)
    expect(rows.every(r => r.status === 'sent' && r.sent === 1)).toBe(true)
    expect(runs.filter(r => r.sent).length).toBeGreaterThan(1)
  }, 60_000)

  it.each(['publish-worker', 'comments-sync', 'reply-worker'])('%s refuses callers without the timer secret', async name => {
    const call = (headers: Record<string, string>) =>
      fetch(`${API_URL}/functions/v1/${name}`, { method: 'POST', headers })
    expect((await call({})).status).toBe(401)
    expect((await call({ 'x-worker-secret': 'wrong' })).status).toBe(401)
    expect((await call({ authorization: `Bearer ${SECRET_KEY}` })).status).toBe(401)
  }, 30_000)

  it('publishes a post and answers a comment within 2 minutes, driven only by the timer', async () => {
    await due(1, 'Timer')
    await asOwner(async () => {
      await db.query(`insert into faq_rules (brand_id, keywords, reply_text, auto_send) values ($1, '{দাম}', '৫০০ টাকা', true)`, [brand])
      await db.query(`select add_test_comment($1, 'এটার দাম কত?', 'Timer')`, [account])
    })
    const start = Date.now()
    await setUrl(process.env.TEST_FUNCTIONS_ORIGIN ?? 'http://supabase_kong_autopost:8000')
    await db.query('delete from comment_sync where account_id = $1', [account])
    await asOwner(() => db.query('select check_comments_now()'))
    const reply = async () => (await db.query(`select d.status, d.approved_by, (select count(*)::int from private.mock_comments m
      where m.parent_id = c.platform_comment_id and m.body = '৫০০ টাকা') sent
      from comments c join reply_drafts d on d.comment_id = c.id where c.account_id = $1 and c.author_name = 'Timer'`, [account])).rows
    const took: Record<string, number> = {}
    while (Object.keys(took).length < 2 && Date.now() - start < 120_000) {
      await new Promise(r => setTimeout(r, 1000))
      if (!took.post && (await results('Timer'))[0].status === 'published') took.post = Math.round((Date.now() - start) / 1000)
      if (!took.reply && (await reply())[0]?.status === 'sent') took.reply = Math.round((Date.now() - start) / 1000)
    }
    expect(await results('Timer')).toEqual([{ status: 'published', sent: 1 }])
    expect(await reply()).toEqual([{ status: 'sent', approved_by: null, sent: 1 }])
    console.log('Seconds taken by the real timer:', took)
  }, 130_000)
})

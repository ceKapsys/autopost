// The real timer, function and database together, with several workers at once.
// Skipped unless a local stack is running; use `npm run test:stack`.
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { supabaseBackend } from '../functions/_shared/backend'
import { mockPlatform } from '../functions/_shared/mock'
import { runWorker } from '../functions/_shared/worker'

const { API_URL, SECRET_KEY, DB_URL } = process.env
const local = /^http:\/\/(127\.0\.0\.1|localhost):/.test(API_URL ?? '')

describe.skipIf(!local)('real timer and workers', () => {
  let db: pg.Client, user: string, brand: string, account: string
  const email = `owner-${randomUUID()}@example.test`
  const backend = supabaseBackend(API_URL!, SECRET_KEY!)
  const setUrl = (u: string | null) => db.query('update private.worker_settings set project_url = $1', [u])

  /** Approves n posts due now, as the signed-in owner. */
  async function due(n: number, text = 'Hello') {
    await db.query('begin')
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', sub: user })])
    await db.query('set local role authenticated')
    for (let i = 0; i < n; i++) {
      await db.query('select save_post($1::jsonb)', [JSON.stringify({
        brand_id: brand, base_text: text, media_ids: [], action: 'approve',
        targets: [{ account_id: account, final_text: `${text} ${i}`, scheduled_at: new Date().toISOString() }],
      })])
    }
    await db.query('commit')
  }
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
    await db.query('delete from accounts where id = $1', [account])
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

  it('refuses callers without the timer secret', async () => {
    const call = (headers: Record<string, string>) =>
      fetch(`${API_URL}/functions/v1/publish-worker`, { method: 'POST', headers })
    expect((await call({})).status).toBe(401)
    expect((await call({ 'x-worker-secret': 'wrong' })).status).toBe(401)
    expect((await call({ authorization: `Bearer ${SECRET_KEY}` })).status).toBe(401)
  }, 30_000)

  it('publishes within 2 minutes of the planned time, driven only by the timer', async () => {
    await due(1, 'Timer')
    const start = Date.now()
    await setUrl(process.env.TEST_FUNCTIONS_ORIGIN ?? 'http://supabase_kong_autopost:8000')
    let rows = await results('Timer')
    while (rows[0].status !== 'published' && Date.now() - start < 120_000) {
      await new Promise(r => setTimeout(r, 1000))
      rows = await results('Timer')
    }
    expect(rows).toEqual([{ status: 'published', sent: 1 }])
    console.log(`Published after ${Math.round((Date.now() - start) / 1000)} seconds`)
  }, 130_000)
})

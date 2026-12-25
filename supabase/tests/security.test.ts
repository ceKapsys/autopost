import { MB, MEDIA_LIMITS } from '../functions/_shared/limits'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type Actor, as, type Db, openDb, OWNER, STRANGER } from './db'

let db: Db
let brand: string, account: string, post: string, target: string, comment: string

beforeAll(async () => { db = await openDb() }, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.q('begin')
  await db.q(`insert into auth.users (id, email, email_confirmed_at)
              values ($1, 'Owner.Test@example.test', now()), ($2, 'stranger@example.test', now())`, [OWNER, STRANGER])
  await db.q(`insert into private.allowed_emails values ('owner.test@example.test')`)
  brand = (await as(db, 'human', `insert into brands (name) values ('Test') returning id`))[0].id
  account = (await as(db, 'service',
    `insert into accounts (brand_id, platform, platform_id, name)
     values ($1, 'facebook', 'test-page', 'Page') returning id`, [brand]))[0].id
  post = (await as(db, 'human', `insert into posts (brand_id, base_text) values ($1, 'Hi') returning id`, [brand]))[0].id
  target = (await as(db, 'human',
    `insert into post_targets (post_id, account_id, final_text, scheduled_at)
     values ($1, $2, 'Hi', now() + interval '1 hour') returning id`, [post, account]))[0].id
  comment = (await as(db, 'service',
    `insert into comments (account_id, platform_comment_id, platform_post_id, author_platform_id, text, commented_at, category)
     values ($1, 'c1', 'p1', 'someone', 'Price?', now(), 'question') returning id`, [account]))[0].id
})
afterEach(async () => { await db.q('rollback') })

const status = async () => (await db.q('select status from post_targets where id = $1', [target]))[0].status
const revision = async () => (await db.q('select revision from post_targets where id = $1', [target]))[0].revision
const submit = () => as(db, 'human', `select set_target_status($1, 'pending_approval')`, [target])
const approve = async (who: Actor = 'human', rev?: number) =>
  as(db, who, 'select approve_targets($1::jsonb)', [JSON.stringify([{ id: target, revision: rev ?? await revision() }])])
const setStatus = (who: Actor, s: string) =>
  as(db, who, `update post_targets set status = $2 where id = $1`, [target, s])
const newReply = async (who: Actor, source = 'human', rule: string | null = null) => who === 'service'
  ? (await as(db, who, `insert into reply_drafts (comment_id, text, source, faq_rule_id)
      values ($1, 'Inbox us', $2, $3) returning id`, [comment, source, rule]))[0].id
  : (await as(db, who, `insert into reply_drafts (comment_id, text, source)
      values ($1, 'Inbox us', $2) returning id`, [comment, source]))[0].id

describe('who can get in', () => {
  const tables = ['app_settings', 'brands', 'accounts', 'schedule_slots', 'media', 'posts', 'version_media',
    'post_targets', 'faq_rules', 'comments', 'reply_drafts', 'audit_log', 'comment_sync']

  it('has row-level security on every table', async () => {
    const open = await db.q(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'private') and c.relkind in ('r', 'p') and not c.relrowsecurity`)
    expect(open).toEqual([])
    const all = await db.q(`select tablename from pg_tables where schemaname = 'public'`)
    expect(all.map(r => r.tablename).sort()).toEqual([...tables].sort())
  })

  it('shows data to the owner only', async () => {
    for (const t of tables) {
      await expect(as(db, 'anon', `select * from ${t}`), t).rejects.toThrow(/permission denied/)
      expect(await as(db, 'stranger', `select * from ${t}`), t).toEqual([])
      expect(await as(db, 'claude', `select * from ${t}`), t).toEqual([])
    }
    expect(await as(db, 'human', 'select * from brands')).not.toEqual([])
  })

  it('gives anonymous visitors no functions at all', async () => {
    const fns = await db.q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute')`)
    expect(fns).toEqual([])
  })

  it('ignores an allow-listed address until it is confirmed', async () => {
    await db.q('update auth.users set email_confirmed_at = null where id = $1', [OWNER])
    expect(await as(db, 'human', 'select * from brands')).toEqual([])
  })

  it('refuses new sign-ups unless allow-listed', async () => {
    const hook = async (email: string) => (await db.q(`select private.before_user_created($1::jsonb) r`,
      [JSON.stringify({ user: { email } })]))[0].r
    expect((await hook('x@example.test')).error.http_code).toBe(403)
    expect(await hook('OWNER.test@example.test')).toEqual({})
    expect((await hook('')).error.http_code).toBe(403)
  })
})

describe('post approval', () => {
  it('lets the owner approve, and records who and when', async () => {
    await submit(); await approve()
    const [t] = await db.q('select status, approved_by, approved_at from post_targets where id = $1', [target])
    expect(t).toMatchObject({ status: 'approved', approved_by: OWNER })
    expect(t.approved_at).toBeTruthy()
  })

  it.each(['claude', 'service', 'stranger', 'anon', 'system'] as Actor[])('refuses approval by %s', async who => {
    await submit()
    await expect(approve(who)).rejects.toThrow()
    await setStatus(who, 'approved').catch(() => {})
    expect(await status()).toBe('pending_approval')
  })

  it('stops the worker at the approval rule itself, not only at the missing approver', async () => {
    await submit()
    await expect(setStatus('service', 'approved')).rejects.toThrow(/Not allowed: pending_approval to approved by service/)
  })

  it('refuses a direct status change, even from the dashboard', async () => {
    await submit()
    await expect(setStatus('human', 'approved')).rejects.toThrow(/permission denied/)
  })

  it.each(['approved', 'publishing', 'published', 'needs_check'])('cannot be created already %s', async s => {
    await expect(as(db, 'service', `insert into post_targets (post_id, account_id, status, scheduled_at, approved_by, approved_at)
      values ($1, $2, $3, now(), $4, now())`, [post, account, s, OWNER])).rejects.toThrow(/must start as/)
  })

  it('refuses to approve a version that changed since it was shown', async () => {
    await submit()
    const seen = await revision()
    await as(db, 'service', `update post_targets set final_text = 'Changed' where id = $1`, [target])
    await expect(approve('human', seen)).rejects.toThrow(/changed since/)
    await approve()
    expect(await status()).toBe('approved')
  })

  it('needs a time before approval', async () => {
    await submit()
    await as(db, 'human', 'update post_targets set scheduled_at = null where id = $1', [target])
    await expect(approve()).rejects.toThrow(/Choose a time/)
  })

  it.each([
    ['text', () => as(db, 'human', `update post_targets set final_text = 'New' where id = $1`, [target])],
    ['time', () => as(db, 'human', `update post_targets set scheduled_at = now() + interval '2 days' where id = $1`, [target])],
    ['post text', () => as(db, 'human', `update posts set base_text = 'New' where id = $1`, [post])],
    ['link', () => as(db, 'human', `update posts set link_url = 'https://example.test' where id = $1`, [post])],
    ['media', () => addMedia()],
    ['text and status together', () => as(db, 'service', `update post_targets set final_text = 'New', status = 'publishing' where id = $1`, [target])],
  ])('returns to pending approval when the %s changes', async (_n, edit) => {
    await submit(); await approve()
    await edit()
    expect(await status()).toBe('pending_approval')
    expect((await db.q('select approved_by from post_targets where id = $1', [target]))[0].approved_by).toBeNull()
  })

  it('returns to pending approval when a description changes, and not when the file is described for another post', async () => {
    const id = await addMedia()
    await submit(); await approve()
    await as(db, 'human', `update media set alt_text = 'New' where id = $1`, [id])
    expect(await status()).toBe('approved')
    expect(await db.q('select alt_text from version_media')).toEqual([{ alt_text: '' }]) // so nothing unseen goes out
    await addMedia(id, 'New')
    expect(await status()).toBe('pending_approval')
  })

  it.each(['human', 'claude', 'service', 'stranger', 'anon'] as Actor[])('lets %s change the photos of a version only through the functions', async who => {
    const id = await addMedia()
    await submit(); await approve()
    for (const sql of [`insert into version_media (version_id, media_id, position) values ('${target}', '${id}', 1)`,
      `update version_media set alt_text = 'x'`, 'delete from version_media', `select private.set_version_media('${target}', '[]')`]) {
      await expect(as(db, who, sql), sql).rejects.toThrow(/permission denied/)
    }
  })

  it('locks content once publishing starts', async () => {
    await submit(); await approve(); await setStatus('service', 'publishing')
    await expect(as(db, 'human', `update post_targets set final_text = 'x' where id = $1`, [target])).rejects.toThrow(/no longer be edited/)
    await expect(as(db, 'human', `update posts set link_url = 'https://x.test' where id = $1`, [post])).rejects.toThrow(/no longer be edited/)
  })

  it('allows only the worker to publish, and only from approved', async () => {
    await submit()
    await expect(setStatus('service', 'publishing')).rejects.toThrow(/Not allowed/)
    await approve()
    await expect(setStatus('service', 'published')).rejects.toThrow(/Not allowed/)
    await setStatus('service', 'publishing')
    await setStatus('service', 'published')
    await expect(setStatus('service', 'publishing')).rejects.toThrow(/Not allowed/)
  })

  it('keeps the post summary in step', async () => {
    const s = async () => (await db.q('select status from posts where id = $1', [post]))[0].status
    expect(await s()).toBe('draft')
    await submit(); expect(await s()).toBe('pending_approval')
    await approve(); expect(await s()).toBe('approved')
  })

  it.each([
    ['everything', 'update app_settings set paused = true'],
    ['the brand', 'update brands set automation_paused = true'],
  ])('stops publishing when %s is paused', async (_n, pause) => {
    await submit(); await approve()
    await as(db, 'human', pause)
    await expect(setStatus('service', 'publishing')).rejects.toThrow(/paused/)
  })
})

async function addMedia(known?: string, alt_text?: string): Promise<string> {
  const id = known ?? (await as(db, 'human', `insert into media (brand_id, storage_path, mime_type, size_bytes)
    values ($1, gen_random_uuid() || '/' || gen_random_uuid() || '.jpg', 'image/jpeg', 1000) returning id`, [brand]))[0].id
  await db.q('select private.set_version_media($1, $2::jsonb)', [target, JSON.stringify([{ media_id: id, alt_text }])])
  return id
}

describe('files', () => {
  it('are private, and take only the types the platforms know', async () => {
    const buckets = await db.q('select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id')
    expect(buckets.map(b => ({ ...b, file_size_limit: Number(b.file_size_limit) }))).toEqual([
      { id: 'inbox', public: false, file_size_limit: 50 * MB, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'] },
      { id: 'media', public: false, file_size_limit: 50 * MB, allowed_mime_types: ['image/jpeg', 'video/mp4', 'video/quicktime'] }])
  })

  it('from the dashboard are always marked as the owner\'s, and cannot skip the checks', async () => {
    const add = (columns: string, values: string) => as(db, 'human', `insert into media (brand_id, storage_path, mime_type, size_bytes${columns})
      values ($1, gen_random_uuid() || '/' || gen_random_uuid() || '.jpg', 'image/jpeg', 1000${values}) returning created_by, source, status`, [brand])
    expect(await add('', '')).toEqual([{ created_by: 'human', source: 'dashboard', status: 'ready' }])
    for (const [c, v] of [[', created_by', `, 'claude'`], [', status', `, 'pending'`], [', source', `, 'url'`], [', sha256', `, repeat('a', 64)`]]) await expect(add(c, v), c).rejects.toThrow(/permission denied/)
    await expect(as(db, 'human', `insert into media (brand_id, storage_path, mime_type, size_bytes) values ($1, '../secret.jpg', 'image/jpeg', 1)`, [brand])).rejects.toThrow(/storage_path/)
    await expect(as(db, 'human', `insert into media (brand_id, mime_type, size_bytes) values ($1, 'image/jpeg', 1)`, [brand])).rejects.toThrow(/media_ready/)
  })

  it('have the same limits in the database and in the code', async () => {
    const [row] = await db.q('select * from private.limits()')
    expect(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)]))).toEqual(MEDIA_LIMITS)
  })
})

describe('reply approval', () => {
  const replyStatus = async (id: string) => (await db.q('select status from reply_drafts where id = $1', [id]))[0].status
  const set = (who: Actor, id: string, s: string) => as(db, who, 'update reply_drafts set status = $2 where id = $1', [id, s])

  it.each(['claude', 'service', 'stranger', 'anon', 'system'] as Actor[])('refuses approval by %s', async who => {
    const id = await newReply('human')
    await expect(as(db, who, 'select approve_reply($1, 1)', [id])).rejects.toThrow()
    await set(who, id, 'approved').catch(() => {})
    await set(who, id, 'sending').catch(() => {})
    await set(who, id, 'sent').catch(() => {})
    expect(await replyStatus(id)).toBe('pending_approval')
  })

  it('returns to pending approval when edited', async () => {
    const id = await newReply('human')
    await as(db, 'human', 'select approve_reply($1, 1)', [id])
    expect(await replyStatus(id)).toBe('approved')
    await as(db, 'human', `update reply_drafts set text = 'Other' where id = $1`, [id])
    expect(await replyStatus(id)).toBe('pending_approval')
    await expect(as(db, 'human', 'select approve_reply($1, 1)', [id])).rejects.toThrow(/changed since/)
  })

  it('cannot fake a rule reply from the dashboard', async () => {
    const id = await newReply('human', 'rule')
    expect((await db.q('select source from reply_drafts where id = $1', [id]))[0].source).toBe('human')
  })

  describe('automatic FAQ replies', () => {
    const rule = async (auto: boolean, text = 'Inbox us') => (await as(db, 'human',
      `insert into faq_rules (brand_id, keywords, reply_text, auto_send) values ($1, '{price}', $2, $3) returning id`,
      [brand, text, auto]))[0].id

    it('sends when the rule allows it', async () => {
      const id = await newReply('service', 'rule', await rule(true))
      await set('service', id, 'approved')
      await set('service', id, 'sending')
      await set('service', id, 'sent')
      expect(await replyStatus(id)).toBe('sent')
    })

    it.each([
      ['auto_send is off', async () => rule(false), null],
      ['the text differs from the rule', async () => rule(true, 'Other text'), null],
      ['the comment is a complaint', async () => rule(true), `update comments set category = 'complaint'`],
      ['the comment is sensitive', async () => rule(true), `update comments set category = 'sensitive'`],
      ['the comment is flagged', async () => rule(true), `select set_comment_status(id, 'flagged') from comments where platform_comment_id = 'c1'`],
      ['the brand is paused', async () => rule(true), 'update brands set automation_paused = true'],
      ['everything is paused', async () => rule(true), 'update app_settings set paused = true'],
    ])('does not send when %s', async (_n, make, change) => {
      const id = await newReply('service', 'rule', await make())
      if (change) await as(db, 'human', change)
      await expect(set('service', id, 'approved')).rejects.toThrow(/Not allowed/)
    })

    it('stops if the rule is switched off after approval', async () => {
      const id = await newReply('service', 'rule', await rule(true))
      await set('service', id, 'approved')
      await as(db, 'human', 'update faq_rules set auto_send = false')
      await expect(set('service', id, 'sending')).rejects.toThrow(/no longer allowed/)
    })
  })
})

describe('tokens', () => {
  it('are readable only by the workers', async () => {
    await as(db, 'service', `select set_account_token($1, 'SECRET-TOKEN', now() + interval '60 days')`, [account])
    expect((await as(db, 'service', 'select get_account_token($1) t', [account]))[0].t).toBe('SECRET-TOKEN')
    for (const who of ['human', 'claude', 'stranger', 'anon'] as Actor[]) {
      await expect(as(db, who, 'select get_account_token($1)', [account]), who).rejects.toThrow(/permission denied/)
      await expect(as(db, who, 'select * from private.account_tokens'), who).rejects.toThrow(/permission denied/)
    }
    expect(JSON.stringify(await as(db, 'human', 'select * from accounts'))).not.toContain('SECRET-TOKEN')
    expect(JSON.stringify(await as(db, 'human', 'select * from audit_log'))).not.toContain('SECRET-TOKEN')
  })
})

describe('records', () => {
  it('logs changes, and nobody can alter the log', async () => {
    await submit(); await approve()
    const log = await as(db, 'human', `select actor_kind, details from audit_log
      where object_id = $1 and action = 'update' order by id desc limit 1`, [target])
    expect(log[0]).toMatchObject({ actor_kind: 'human', details: { status: { from: 'pending_approval', to: 'approved' } } })
    for (const who of ['human', 'claude', 'service'] as Actor[]) {
      await expect(as(db, who, 'delete from audit_log'), who).rejects.toThrow(/permission denied/)
      await expect(as(db, who, `update audit_log set action = 'x'`), who).rejects.toThrow(/permission denied/)
    }
  })

  it('stores each platform comment once', async () => {
    await expect(as(db, 'service', `insert into comments (account_id, platform_comment_id, platform_post_id, commented_at)
      values ($1, 'c1', 'p1', now())`, [account])).rejects.toThrow(/unique/)
  })

  it('adds the default schedule for each platform', async () => {
    const slots = await as(db, 'human', 'select weekday, local_time from schedule_slots where account_id = $1 order by 1', [account])
    expect(slots).toEqual([0, 2, 4].map(weekday => ({ weekday, local_time: '20:10:00' })))
  })

  it('rejects an unknown timezone', async () => {
    await expect(as(db, 'human', `insert into brands (name, timezone) values ('x', 'Asia/Nowhere')`)).rejects.toThrow(/time zone/)
  })
})

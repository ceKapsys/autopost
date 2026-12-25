import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type Actor, as, type Db, openDb, OWNER, OWNER_SESSION, type Row } from './db'

let db: Db, brand: string, fb: string, ig: string

const call = (who: Actor, fn: string, args: Record<string, unknown> = {}) => {
  const names = Object.keys(args)
  return as(db, who, `select ${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`,
    Object.values(args).map(v => v !== null && typeof v === 'object' ? JSON.stringify(v) : v)).then(r => r[0]?.r)
}
const names = async () => (await db.q('select unnest(private.backup_tables()) t')).map(r => r.t as string)
const all = async (t: string): Promise<Row[]> => (await db.q(`select to_jsonb(x) r from ${t} x order by to_jsonb(x)::text`)).map(r => r.r)

beforeAll(async () => { db = await openDb() }, 60_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.q('begin')
  await db.q(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'owner.test@example.test', now())`, [OWNER])
  await db.q('insert into auth.sessions (id, user_id) values ($1, $2)', [OWNER_SESSION, OWNER])
  await db.q(`insert into private.allowed_emails values ('owner.test@example.test')`)
  await wipe()
  brand = (await as(db, 'human', `insert into brands (name, voice_notes) values ('নমুনা', 'Be kind.') returning id`))[0].id
  fb = await call('human', 'add_test_account', { p_brand: brand, p_platform: 'facebook' })
  ig = await call('human', 'add_test_account', { p_brand: brand, p_platform: 'instagram' })
})
afterEach(async () => { await db.q('rollback') })

/** An empty project, as after "supabase db push". */
async function wipe() {
  const tables = (await names()).reverse()
  for (const t of tables) await db.q(`alter table ${t} disable trigger user`)
  for (const t of tables) if (!/app_settings|category_words/.test(t)) await db.q(`delete from ${t}`)
  for (const t of tables) await db.q(`alter table ${t} enable trigger user`)
  await db.q('update app_settings set paused = false, last_backup_at = null')
}
/** Puts a post or reply in any state, past the rules. */
async function force(table: string, id: string, set: string) {
  await db.q(`alter table ${table} disable trigger user`)
  await db.q(`update ${table} set ${set} where id = $1`, [id])
  await db.q(`alter table ${table} enable trigger user`)
}
const APPROVED = `approved_by = '${OWNER}', approved_at = now()`

async function fill() {
  const media = (await as(db, 'human', `insert into media (brand_id, storage_path, mime_type, size_bytes, width, height)
    values ($1, gen_random_uuid() || '/' || gen_random_uuid() || '.jpg', 'image/jpeg', 100, 800, 800),
           ($1, gen_random_uuid() || '/' || gen_random_uuid() || '.jpg', 'image/jpeg', 100, 800, 800) returning id, storage_path`, [brand]))
  await db.q(`insert into storage.objects (bucket_id, name, metadata) values ('media', $1, '{"size": 100}')`, [media[0].storage_path])
  const target: Record<string, string> = {}
  for (const status of ['draft', 'pending_approval', 'approved', 'publishing', 'published', 'failed', 'needs_check', 'cancelled']) {
    const post = await call('human', 'save_post', { p: { brand_id: brand, title: status, base_text: 'হ্যালো', 
      action: 'draft', targets: [{ account_id: fb, media: status === 'approved' ? [{ media_id: media[0].id, alt_text: 'লাল' }] : [], final_text: `${status} হ্যালো`, scheduled_at: new Date(Date.now() - 60_000).toISOString() }] } })
    target[status] = (await db.q('select id from post_targets where post_id = $1', [post]))[0].id
    await force('post_targets', target[status], `status = '${status}', attempts = 2, claim_token = gen_random_uuid(),
      next_attempt_at = now() - interval '1 minute', submit_started_at = now(), ${APPROVED}
      ${status === 'published' ? `, published_at = now(), platform_post_id = 'p1'` : ''}`)
  }
  await db.q('update post_targets set status = status')
  await as(db, 'human', `insert into faq_rules (brand_id, keywords, reply_text, auto_send) values ($1, '{hello}', 'Hi!', true)`, [brand])
  const reply: Record<string, string> = {}
  for (const status of ['pending_approval', 'approved', 'sending', 'sent', 'failed', 'needs_check', 'rejected']) {
    await call('service', 'store_comments', { p_account: fb, p_comments: [{ id: status, post_id: 'p1', author_id: status, author_name: 'রিনা', text: 'Nice work', at: new Date().toISOString() }] })
    const c = (await db.q('select id from comments where platform_comment_id = $1', [status]))[0].id
    await call('human', 'save_reply', { p_comment: c, p_text: `${status} ধন্যবাদ`, p_approve: false })
    reply[status] = (await db.q('select id from reply_drafts where comment_id = $1', [c]))[0].id
    await force('reply_drafts', reply[status], `status = '${status}', next_attempt_at = now() - interval '1 minute', ${APPROVED}`)
  }
  await db.q(`insert into private.category_words (category, word) values ('praise', 'fantabulous')`)
  return { target, reply, media }
}
const restore = async (backup: unknown) => {
  await call('human', 'upload_backup', { p_backup: backup })
  return (await db.q('select private.restore_backup() r'))[0].r as string
}

describe('backups', () => {
  it('cover every table, except those left out on purpose', async () => {
    const LEFT_OUT = ['account_tokens', 'allowed_emails', 'worker_settings', 'function_calls', 'restore_file', 'mock_posts', 'mock_comments',
      'connect_states', 'found_accounts', 'forgotten_comments',
      // After a restore Claude may not approve until the owner says so again.
      'claude_rights', 'approval_questions'].map(t => `private.${t}`)
    const every = (await db.q(`select schemaname || '.' || tablename t from pg_tables where schemaname in ('public', 'private')`)).map(r => r.t)
    expect(every.sort()).toEqual([...await names(), ...LEFT_OUT].sort())
  })

  it('hold no token, and only the owner in the dashboard can make one', async () => {
    await call('service', 'set_account_token', { p_account: fb, p_token: 'SECRET-TOKEN', p_expires_at: '2030-01-01' })
    const text = JSON.stringify(await call('human', 'export_backup'))
    expect(text).toContain('Be kind.')
    expect(text).not.toMatch(/SECRET-TOKEN|vault|owner\.test@/)
    for (const who of ['claude', 'stranger', 'anon', 'service'] as const) {
      await expect(call(who, 'export_backup'), who).rejects.toThrow(/Not allowed|permission denied/)
      await expect(call(who, 'upload_backup', { p_backup: {} }), who).rejects.toThrow(/Not allowed|permission denied/)
      await expect(call(who, 'private.restore_backup'), who).rejects.toThrow(/permission denied/)
    }
    await expect(call('human', 'private.restore_backup')).rejects.toThrow(/permission denied/)
  })

  it('come back complete in an empty project', async () => {
    await fill()
    const before: Record<string, Row[]> = {}
    for (const t of await names()) before[t] = await all(t)
    const backup = JSON.parse(JSON.stringify(await call('human', 'export_backup')))
    await wipe()
    await db.q(`delete from private.category_words where word = 'fantabulous'`)
    expect(await restore(backup)).toBe('Restored 1 brands, 8 posts and 7 comments. Everything is paused and nothing is approved.')

    for (const t of ['private.category_words', 'public.brands', 'public.accounts', 'public.schedule_slots', 'public.version_media', 'public.comments', 'public.comment_sync']) {
      expect(await all(t), t).toEqual(before[t])
    }
    const finished = (rows: Row[]) => rows.filter(r => ['published', 'failed', 'cancelled', 'sent', 'rejected'].includes(r.status)).map(({ updated_at: _, ...r }) => r)
    for (const t of ['public.post_targets', 'public.reply_drafts']) {
      expect(await all(t), t).toHaveLength(before[t].length)
      expect(finished(await all(t)), t).toEqual(finished(before[t]))
    }
    expect((await all('public.audit_log')).slice(0, before['public.audit_log'].length)).toEqual(before['public.audit_log'])
    expect(await db.q(`select actor_kind, action, details from audit_log order by id desc limit 1`)).toEqual([
      { actor_kind: 'system', action: 'restore', details: { made_at: backup.made_at } }])
    expect(await db.q('select 1 from private.restore_file')).toEqual([])
  })

  it('never bring back an approval, so nothing goes out twice', async () => {
    const { target, reply } = await fill()
    const backup = await call('human', 'export_backup')
    await wipe()
    await restore(backup)

    const status = async (table: string, id: string) => (await db.q(`select status, approved_by, next_attempt_at, last_error from ${table} where id = $1`, [id]))[0]
    for (const s of ['pending_approval', 'approved']) {
      expect(await status('post_targets', target[s]), s).toEqual({ status: 'pending_approval', approved_by: null, next_attempt_at: null, last_error: expect.stringMatching(/may have been sent since/) })
      expect(await status('reply_drafts', reply[s]), s).toEqual({ status: 'pending_approval', approved_by: null, next_attempt_at: null, last_error: expect.stringMatching(/may have been sent since/) })
    }
    expect(await status('post_targets', target.publishing)).toMatchObject({ status: 'needs_check', next_attempt_at: null })
    expect(await status('reply_drafts', reply.sending)).toMatchObject({ status: 'needs_check', next_attempt_at: null })
    expect((await db.q('select title, status from posts')).every(p => p.status === { approved: 'pending_approval', publishing: 'needs_check' }[p.title as string] || p.status === p.title)).toBe(true)

    // Even after pressing Resume, the workers find nothing to do.
    expect((await db.q('select paused from app_settings'))[0].paused).toBe(true)
    await as(db, 'human', 'update app_settings set paused = false')
    for (const fn of ['claim_publish', 'claim_reply', 'claim_check', 'claim_reply_check']) expect(await call('service', fn, fn === 'claim_publish' ? { p_private_files: true } : {}), fn).toBeNull()
    expect((await db.q('select auto_send from faq_rules'))[0].auto_send).toBe(false)
    // The rules are back on.
    await expect(db.q(`update post_targets set status = 'approved' where id = $1`, [target.approved])).rejects.toThrow(/Not allowed/)
  })

  it('ask for real accounts to be reconnected, and for photos that did not come back', async () => {
    const { target, media } = await fill()
    await force('accounts', ig, `is_test = false, token_expires_at = now()`)
    const backup = await call('human', 'export_backup')
    await wipe()
    await db.q('update storage.objects set name = $2 where name = $1', media.map(m => m.storage_path)) // only the second came back
    await restore(backup)
    expect(await db.q('select status, token_expires_at from accounts where id = $1', [ig])).toEqual([{ status: 'needs_reconnect', token_expires_at: null }])
    expect(await db.q('select id from media where file_deleted and removed_at is not null')).toEqual([{ id: media[0].id }])
    expect((await as(db, 'human', 'select problem(t) p from post_targets t where id = $1', [target.approved]))[0].p).toMatch(/deleted/)
  })

  it('from before each version had its own photos still work', async () => {
    const { target, media } = await fill()
    const backup = await call('human', 'export_backup')
    const [{ post_id }] = await db.q('select post_id from post_targets where id = $1', [target.approved])
    delete backup.tables['public.version_media']
    backup.tables['public.post_media'] = [{ post_id, media_id: media[0].id, position: 0 }]
    for (const m of backup.tables['public.media']) for (const c of ['status', 'source', 'kind', 'created_by', 'cropped']) delete m[c]
    await wipe()
    await restore(backup)
    expect(await db.q('select * from version_media')).toEqual([{ version_id: target.approved, media_id: media[0].id, position: 0, alt_text: 'লাল' }])
    expect(await db.q('select distinct status, source, kind from media')).toEqual([{ status: 'ready', source: 'dashboard', kind: 'photo' }])
  })

  it('from before a new column existed still work', async () => {
    await fill()
    const backup = await call('human', 'export_backup')
    for (const b of backup.tables['public.brands']) { delete b.private_reply; b.gone_column = 1 }
    await wipe()
    await restore(backup)
    expect((await db.q('select private_reply from brands'))[0].private_reply).not.toBe('')
  })

  it('are refused when incomplete, or when the project already holds data', async () => {
    const backup = await call('human', 'export_backup')
    await expect(call('human', 'upload_backup', { p_backup: backup })).rejects.toThrow(/already holds brands/)
    await wipe()
    await expect(db.q('savepoint a').then(() => db.q('select private.restore_backup()'))).rejects.toThrow(/npm run restore/)
    await db.q('rollback to savepoint a')
    const { 'public.posts': _, ...tables } = backup.tables
    for (const bad of [{}, { ...backup, format: 2 }, { ...backup, tables }]) {
      await expect(call('human', 'upload_backup', { p_backup: bad })).rejects.toThrow(/not a complete backup/)
    }
    await call('human', 'upload_backup', { p_backup: backup })
    await as(db, 'human', `insert into brands (name) values ('New')`)
    await expect(db.q('select private.restore_backup()')).rejects.toThrow(/already holds brands/)
  })
})

describe('usage', () => {
  it('is measured, and shown only in the dashboard', async () => {
    await fill()
    await force('post_targets', (await db.q('select id from post_targets limit 1'))[0].id, `published_at = now() - interval '25 hours'`)
    await db.q('delete from private.function_calls')
    const { storage } = await call('human', 'usage_report')
    await db.q(`insert into storage.objects (bucket_id, name, metadata) values ('media', 'x', '{"size": 700}')`)
    for (let i = 0; i < 3; i++) await db.q(`select private.count_call('mcp')`)
    await db.q(`select private.count_call('reply-worker')`)
    await db.q(`insert into private.function_calls values ('2020-01-01', 'mcp', 99)`)
    const u = await call('human', 'usage_report')
    expect(u).toMatchObject({ storage: storage + 700, calls: 4, instagram: [{ id: ig, published: 0 }], last_backup_at: null, backup_due: false })
    expect(u.database).toBeGreaterThan(1_000_000)
    for (const who of ['claude', 'stranger'] as const) expect(await call(who, 'usage_report'), who).toBeNull()
    await expect(call('anon', 'usage_report')).rejects.toThrow(/permission denied/)
  })

  it('counts what Instagram published in the last 24 hours', async () => {
    const { target } = await fill()
    await force('post_targets', target.published, `account_id = '${ig}'`)
    await force('post_targets', target.failed, `account_id = '${ig}', published_at = now() - interval '25 hours'`)
    expect((await call('human', 'usage_report')).instagram).toEqual([expect.objectContaining({ published: 1 })])
  })

  it('says when a backup is due', async () => {
    const due = async () => (await call('human', 'usage_report')).backup_due
    await force('brands', brand, `created_at = now() - interval '9 days'`)
    expect(await due()).toBe(true)
    await as(db, 'human', 'update app_settings set last_backup_at = now()')
    expect(await due()).toBe(false)
    await as(db, 'human', `update app_settings set last_backup_at = now() - interval '9 days'`)
    expect(await due()).toBe(true)
  })

  it('counts Claude\'s calls and nobody else\'s', async () => {
    const { CLAUDE_SESSION } = await import('./db')
    await db.q('insert into auth.sessions (id, user_id) values ($1, $2)', [CLAUDE_SESSION, OWNER])
    await db.q('delete from private.function_calls')
    expect(await call('claude', 'mcp_check')).toBe(true)
    expect(await call('human', 'mcp_check')).toBe(false)
    expect(await db.q('select name, calls from private.function_calls')).toEqual([{ name: 'mcp', calls: 1 }])
  })
})

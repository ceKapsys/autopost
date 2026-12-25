import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Backend } from '../functions/_shared/backend'
import { type CommentPlatform, type FoundComment, runReplies, runSync } from '../functions/_shared/comments'
import { mockComments } from '../functions/_shared/mock'
import { PlatformError } from '../functions/_shared/platform'
import { type Actor, as, type Db, openDb, OWNER, type Row } from './db'

let db: Db, backend: Backend, brand: string, account: string, n: number

beforeAll(async () => { db = await openDb() }, 60_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  n = 0
  await db.q('begin')
  await db.q(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'owner.test@example.test', now())`, [OWNER])
  await db.q(`insert into private.allowed_emails values ('owner.test@example.test')`)
  backend = {
    rpc: async (fn, args = {}) => {
      const names = Object.keys(args)
      return (await as(db, 'service', `select ${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`,
        Object.values(args).map(v => Array.isArray(v) ? JSON.stringify(v) : v)))[0].r as any
    },
    deleteFiles: async () => {},
    mediaUrl: async p => `https://files.example.test/${p}`,
  }
  brand = (await as(db, 'human', `insert into brands (name) values ('Test') returning id`))[0].id
  account = (await as(db, 'human', `select add_test_account($1, 'facebook') id`, [brand]))[0].id
})
afterEach(async () => { await db.q('rollback') })

const found = (text: string, over: Partial<FoundComment> = {}): FoundComment => {
  const id = `c${++n}`
  return { id, parent_id: null, post_id: 'p1', author_id: `person-${id}`, author_name: 'Rina', text, at: new Date().toISOString(), own: false, ...over }
}
const store = (...c: FoundComment[]) => backend.rpc<number>('store_comments', { p_account: account, p_comments: c })
const rule = async (auto_send = true, keywords = ['price', 'dam', 'দাম'], reply_text = 'It is 500 taka.', language = 'en') =>
  (await as(db, 'human', `insert into faq_rules (brand_id, keywords, reply_text, language, auto_send)
    values ($1, $2, $3, $4, $5) returning id`, [brand, keywords, reply_text, language, auto_send]))[0].id as string
const comment = async (id = `c${n}`) => (await db.q('select * from comments where platform_comment_id = $1 and account_id = $2', [id, account]))[0]
const drafts = async (id = `c${n}`) => db.q(`select d.* from reply_drafts d join comments c on c.id = d.comment_id
  where c.platform_comment_id = $1 and c.account_id = $2 order by d.created_at`, [id, account])
const sensitive = () => as(db, 'human', 'update brands set sensitive_mode = true where id = $1', [brand])
const sent = async () => (await db.q('select body from private.mock_comments where account_id = $1 and author is null', [account])).map(r => r.body)
const send = (over: Partial<CommentPlatform> = {}) => runReplies(backend, () => ({ ...mockComments(backend), ...over }))
const save = (text: string, approve = true, d?: Row, who: Actor = 'human', c?: string) => comment(c).then(x =>
  as(db, who, 'select save_reply($1, $2, $3, $4, $5)', [x.id, text, approve, d?.id ?? null, d?.revision ?? null]))
const wait = () => db.q(`update reply_drafts set next_attempt_at = now() where next_attempt_at is not null`)

describe('sorting comments', () => {
  const kind = async (text: string, mode = false) => (await db.q('select private.classify($1, $2) c', [text, mode]))[0].c
  it.each([
    ['How do I join?', 'question'], ['কিভাবে যোগ দেব', 'question'], ['eta kothay pabo', 'question'], ['Really?', 'question'],
    ['Price please', 'lead'], ['এটার দামটা কত ভাই', 'lead'], ['dam koto vai', 'lead'], ['ami order korte chai', 'lead'],
    ['Great work!', 'praise'], ['অনেক সুন্দর হয়েছে', 'praise'], ['khub shundor', 'praise'],
    ['I want a refund, very bad', 'complaint'], ['টাকা ফেরত দিন', 'complaint'], ['product ta kharap', 'complaint'],
    ['Good price but never received it', 'complaint'], ['ভালো না', 'complaint'],
    ['Earn money from home!!!', 'spam'], ['Hmm', 'unknown'], ['', 'unknown'], ['👍👍', 'unknown'],
  ])('%s is %s', async (text, c) => { expect(await kind(text)).toBe(c) })

  it.each(['Amar rogir report kobe pabo?', 'আমার জ্বর তিন দিন', 'Is this medicine safe?', 'test er dam koto', 'my mother has diabetes, price?', 'রিপোর্টটা পেয়েছি, ধন্যবাদ', 'FEVER!!!'])(
    'treats "%s" as sensitive only in sensitive mode', async text => {
      expect(await kind(text, true)).toBe('sensitive')
      expect(await kind(text)).not.toBe('sensitive')
    })
  it('does not mistake common Banglish words for English health words', async () => {
    expect(await kind('Delivery paini, taka ferot chai', true)).toBe('complaint')
    expect(await kind('eta stock e ache?', true)).toBe('lead')
    expect(await kind('Rashed vai dam koto', true)).toBe('lead')
  })
  it('does not match inside other Latin words', async () => {
    expect(await kind('A badge and a fakery', false)).toBe('unknown')
  })
  it('sees through letter variants, joiners and emoji', async () => {
    expect(await kind('ভু\u09af\u09bcা')).toBe('complaint')
    expect(await kind('ভু\u09dfা')).toBe('complaint')
    expect(await kind('𝐩𝐫𝐢𝐜𝐞🙏')).toBe('lead')
  })
})

describe('collecting', () => {
  it('stores each comment once and skips our own', async () => {
    const a = found('Hello'), own = found('Our reply', { own: true, parent_id: 'x' }), sameId = found('Also ours')
    sameId.author_id = (await db.q('select platform_id from accounts where id = $1', [account]))[0].platform_id
    expect(await store(a, own, sameId)).toBe(1)
    expect(await store(a, own, sameId)).toBe(0)
    expect(await db.q('select 1 from comments where account_id = $1', [account])).toHaveLength(1)
  })

  it('checks each account at most every 9 minutes and records failures without stopping', async () => {
    const other = (await as(db, 'human', `select add_test_account($1, 'instagram') id`, [brand]))[0].id
    const pick = (a: { account_id: string }): CommentPlatform => ({ ...mockComments(backend), recent: async () => {
      if (a.account_id === other) throw new Error('secret-url?access_token=abc')
      return [found('Hello')]
    } })
    // Other accounts may exist when this runs on a shared local database.
    await db.q('update accounts set status = $1 where brand_id <> $2', ['disconnected', brand])
    expect(await runSync(backend, pick)).toEqual({ accounts: 1, comments: 1, failed: 1 })
    expect(await runSync(backend, pick)).toEqual({ accounts: 0, comments: 0, failed: 0 })
    const error = (await db.q('select error from comment_sync where account_id = $1', [other]))[0].error
    expect(error).toBe('Could not reach the platform.')
  })

  it('collects a test comment through the whole path', async () => {
    await as(db, 'human', `select add_test_comment($1, 'dam koto?', 'Karim')`, [account])
    await db.q('update accounts set status = $1 where brand_id <> $2', ['disconnected', brand])
    await runSync(backend, () => mockComments(backend))
    expect(await db.q('select author_name, category, status from comments where account_id = $1', [account]))
      .toEqual([{ author_name: 'Karim', category: 'lead', status: 'new' }])
  })

  it('drops the suggestion when the owner already answered in the app', async () => {
    await rule(true)
    const c = found('price?')
    await store(c)
    expect((await drafts())[0].status).toBe('approved')
    await store(found('Answered by hand', { own: true, parent_id: c.id }))
    expect((await comment(c.id)).status).toBe('replied')
    expect((await drafts(c.id))[0].status).toBe('rejected')
    await send()
    expect(await sent()).toEqual([])
  })
})

describe('a first sync of a busy account', () => {
  it('stores everything in parts and never answers what the owner already answered', async () => {
    await rule(true)
    await as(db, 'human', 'update app_settings set auto_reply_hourly_limit = 200')
    await db.q('update accounts set status = $1 where brand_id <> $2', ['disconnected', brand])
    const all = Array.from({ length: 150 }, () => found('price?'))
    const own = all.slice(0, 50).map(c => found('By hand', { own: true, parent_id: c.id }))
    let calls = 0
    const counting: Backend = { ...backend, rpc: async (fn, args) => {
      const r = await backend.rpc<any>(fn, args)
      if (fn === 'store_comments' && ++calls === 1) {
        expect(await db.q(`select 1 from reply_drafts d join comments c on c.id = d.comment_id
          where c.account_id = $1 and c.platform_comment_id = 'c1'`, [account])).toEqual([])
      }
      return r
    } }
    expect(await runSync(counting, () => ({ ...mockComments(backend), recent: async () => [...own, ...all] })))
      .toEqual({ accounts: 1, comments: 150, failed: 0 })
    expect(calls).toBe(2)
    expect((await db.q(`select status, count(*)::int n from comments where account_id = $1 group by 1 order by 1`, [account])))
      .toEqual([{ status: 'drafted', n: 100 }, { status: 'replied', n: 50 }])
  })
})

describe('FAQ rules', () => {
  it('drafts the fixed text and waits for approval by default', async () => {
    await rule(false)
    await store(found('দামটা বলবেন?'))
    expect((await drafts())[0]).toMatchObject({ text: 'It is 500 taka.', source: 'rule', status: 'pending_approval' })
    expect((await comment()).status).toBe('drafted')
    await send()
    expect(await sent()).toEqual([])
  })
  it('sends at once only when auto_send is on', async () => {
    await rule(true)
    await store(found('price?'))
    expect(await send()).toEqual({ sent: 1 })
    expect(await send()).toEqual({})
    expect(await sent()).toEqual(['It is 500 taka.'])
    expect((await comment()).status).toBe('replied')
  })
  it('prefers a Bangla rule for a Bangla comment', async () => {
    await rule(false)
    await rule(false, ['দাম', 'dam'], '৫০০ টাকা।', 'bn')
    await store(found('দাম কত'))
    expect((await drafts())[0].text).toBe('৫০০ টাকা।')
    await store(found('dam koto'))
    expect((await drafts())[0].text).toBe('It is 500 taka.')
  })
  it('refuses keywords that would match everything', async () => {
    await expect(rule(true, [' ', '?!', '*'])).rejects.toThrow(/keyword/)
    await rule(true, ['*', 'price'])
    await store(found('Hello there'))
    expect(await drafts()).toEqual([])
  })

  it.each<[string, () => Promise<unknown>, Partial<FoundComment> & { text?: string }]>([
    ['a complaint', async () => {}, { text: 'price is a fraud' }],
    ['an old comment', async () => {}, { at: new Date(Date.now() - 25 * 3600e3).toISOString() }],
    ['an unknown author', async () => {}, { author_id: null }],
    ['a paused brand', () => as(db, 'human', 'update brands set automation_paused = true where id = $1', [brand]), {}],
    ['a full pause', () => as(db, 'human', 'update app_settings set paused = true'), {}],
    ['a limit of zero', () => as(db, 'human', 'update app_settings set auto_reply_hourly_limit = 0'), {}],
  ])('never answers %s by itself', async (_n, prepare, over) => {
    await rule(true)
    await prepare()
    await store(found('price?', over))
    expect((await drafts())[0].status).toBe('pending_approval')
    await send()
    expect(await sent()).toEqual([])
  })
  it('looks at the words again, even if the stored category says it is harmless', async () => {
    const id = await rule(true)
    await store(found('price is a fraud'))
    await as(db, 'human', `update comments set category = 'lead'`)
    const d = (await drafts())[0]
    expect(d).toMatchObject({ faq_rule_id: id, status: 'pending_approval' })
    await expect(as(db, 'service', `update reply_drafts set status = 'approved' where id = $1`, [d.id])).rejects.toThrow(/Not allowed/)
  })
  it('suggests nothing for spam', async () => {
    await rule(true)
    await store(found('price? earn money today'))
    expect(await drafts()).toEqual([])
  })
  it('leaves a rule with [CONFIRM] for the owner', async () => {
    await rule(true, ['price'], 'It is [CONFIRM] taka.')
    await store(found('price?'))
    expect((await drafts())[0].status).toBe('pending_approval')
    const d = (await drafts())[0]
    await expect(save(d.text, true, d)).rejects.toThrow(/CONFIRM/)
  })

  it('stops at the hourly limit and once per person per post', async () => {
    await rule(true)
    await as(db, 'human', 'update app_settings set auto_reply_hourly_limit = 3')
    const same = { author_id: 'rina' }
    await store(found('price?', same), found('price??', same), found('price?', { ...same, post_id: 'p2' }), found('price?'), found('price?'))
    const states = await Promise.all([1, 2, 3, 4, 5].map(async i => (await drafts(`c${i}`))[0].status))
    expect(states).toEqual(['approved', 'pending_approval', 'approved', 'approved', 'pending_approval'])
    expect(await send()).toEqual({ sent: 3 })
    // An hour later there is room again, but not for the same person on the same post.
    await db.q(`update reply_drafts set submit_started_at = now() - interval '61 minutes' where status = 'sent'`)
    await store(found('price?', same), found('price?'))
    expect((await drafts('c6'))[0].status).toBe('pending_approval')
    expect((await drafts('c7'))[0].status).toBe('approved')
  })

  it.each<[string, () => Promise<unknown>]>([
    ['the rule is switched off', () => as(db, 'human', 'update faq_rules set auto_send = false')],
    ['the rule text changes', () => as(db, 'human', `update faq_rules set reply_text = 'New'`)],
    ['the rule is deleted', () => as(db, 'human', 'delete from faq_rules')],
    ['the owner marks it a complaint', () => as(db, 'human', `update comments set category = 'complaint'`)],
    ['the owner flags it', async () => as(db, 'human', `select set_comment_status($1, 'flagged', 'Check')`, [(await comment()).id])],
  ])('withdraws an unsent automatic reply when %s', async (_n, change) => {
    await rule(true)
    await store(found('price?'))
    expect((await drafts())[0].status).toBe('approved')
    await change()
    await send()
    expect((await drafts())[0].status).toBe('pending_approval')
    expect(await sent()).toEqual([])
  })
})

describe('sensitive mode', () => {
  beforeEach(sensitive)
  const invitation = async () => (await db.q('select private_reply from brands where id = $1', [brand]))[0].private_reply

  it.each(['report er price koto?', 'আমার মায়ের জ্বর, দাম কত?', 'price of this medicine'])(
    'suggests only the private invitation for "%s", and never sends it by itself', async text => {
      await rule(true)
      await store(found(text))
      expect(await comment()).toMatchObject({ category: 'sensitive' })
      expect((await drafts())[0]).toMatchObject({ text: await invitation(), status: 'pending_approval' })
      await send()
      expect(await sent()).toEqual([])
    })
  it('answers by itself only when every word is known to be harmless', async () => {
    await rule(true)
    await store(found('price koto vai?'), found('দাম কত আপু 🙏'), found('price? amar shorir ta valo na jani na keno'),
      found('price for my zoster'), found('price السعر للمريض'))
    const states = await Promise.all([1, 2, 3, 4, 5].map(async i => (await drafts(`c${i}`))[0].status))
    expect(states).toEqual(['approved', 'approved', 'pending_approval', 'pending_approval', 'pending_approval'])
  })
  it.each<Actor>(['claude', 'service'])('refuses any other suggestion from %s', async who => {
    await store(found('Amar rogir report kobe pabo?'))
    const c = await comment()
    await db.q('delete from reply_drafts where comment_id = $1', [c.id])
    // Bypasses row security, to prove that the rule itself holds.
    const insert = async (text: string) => {
      await db.q(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(who === 'service' ? { role: 'service_role' }
        : { role: 'authenticated', sub: OWNER, client_id: 'x' })])
      await db.q('savepoint s')
      try { await db.q(`insert into reply_drafts (comment_id, text, source) values ($1, $2, 'claude')`, [c.id, text]) }
      catch (e) { await db.q('rollback to savepoint s'); throw e }
    }
    await expect(insert('Your report is ready, visit us.')).rejects.toThrow(/sensitive/)
    await insert(await invitation())
    await db.q(`select set_config('request.jwt.claims', '', true)`)
  })
  it('covers comments already waiting when it is switched on', async () => {
    await as(db, 'human', 'update brands set sensitive_mode = false where id = $1', [brand])
    await rule(true)
    await store(found('fever test price?'))
    expect((await drafts())[0].status).toBe('approved')
    await sensitive()
    expect((await comment()).category).toBe('sensitive')
    await send()
    expect(await sent()).toEqual([])
  })
})

describe('approving and sending', () => {
  it.each<Actor>(['claude', 'service', 'stranger', 'anon'])('%s cannot use the dashboard actions', async who => {
    await store(found('Hello'))
    const id = (await comment()).id
    await expect(save('Hi', true, undefined, who)).rejects.toThrow()
    await expect(as(db, who, `select set_comment_status($1, 'ignored')`, [id])).rejects.toThrow()
    await expect(as(db, who, 'select resolve_reply_check($1, false)', [id])).rejects.toThrow()
    await expect(as(db, who, `select add_test_comment($1, 'x')`, [account])).rejects.toThrow()
  })
  it.each<Actor>(['human', 'claude', 'stranger', 'anon'])('%s cannot use the worker steps', async who => {
    for (const call of ['claim_reply()', 'claim_reply_check()', 'claim_comment_sync()', `store_comments('${account}', '[]')`,
      `mock_reply('${account}', 'c', 'x')`, `finish_reply('${account}', '${account}', 'sent')`]) {
      await expect(as(db, who, `select ${call}`)).rejects.toThrow(/permission denied/)
    }
  })

  it('sends only what was approved, once', async () => {
    await store(found('Hello'), found('Hi'))
    await save('Welcome!', true, undefined, 'human', 'c1')
    await save('Not yet', false, undefined, 'human', 'c2')
    expect(await send()).toEqual({ sent: 1 })
    expect(await send()).toEqual({})
    expect(await sent()).toEqual(['Welcome!'])
  })
  it('refuses a draft that changed since it was opened', async () => {
    await store(found('Hello'))
    await save('One', false)
    const old = (await drafts())[0]
    await save('Two', false, old)
    await expect(save('One', true, old)).rejects.toThrow(/changed since/)
    await expect(save('Another')).rejects.toThrow(/changed since/)
  })
  it('sends nothing while paused, then resumes', async () => {
    await store(found('Hello'))
    await save('Welcome!')
    await as(db, 'human', 'update app_settings set paused = true')
    expect(await send()).toEqual({})
    await as(db, 'human', 'update app_settings set paused = false')
    expect(await send()).toEqual({ sent: 1 })
  })
  it('ignoring a comment cancels its approved reply', async () => {
    await store(found('Hello'))
    await save('Welcome!')
    await as(db, 'human', `select set_comment_status($1, 'ignored')`, [(await comment()).id])
    expect(await send()).toEqual({})
    expect((await drafts())[0].status).toBe('rejected')
  })

  it('retries a clear refusal three times, then stops', async () => {
    await store(found('Hello'))
    await save('Hi [mock:temporary]')
    for (let i = 0; i < 3; i++) { expect(await send()).toEqual({ approved: 1 }); expect(await send()).toEqual({}); await wait() }
    expect(await send()).toEqual({ failed: 1 })
    await wait()
    expect(await send()).toEqual({})
    const d = (await drafts())[0]
    await save('Fixed', true, d)
    expect(await send()).toEqual({ sent: 1 })
  })
  it('never resends when the answer was lost, and finds the reply instead', async () => {
    await store(found('Hello'))
    await save('Hi [mock:lost]')
    expect(await send()).toEqual({ needs_check: 1 })
    await wait()
    expect(await send()).toEqual({ checked_sent: 1 })
    expect(await sent()).toHaveLength(1)
  })
  it('leaves an unclear reply to the owner', async () => {
    await store(found('Hello'))
    await save('Hi [mock:silent]')
    await send()
    for (let i = 0; i < 4; i++) { await wait(); await send() }
    const d = (await drafts())[0]
    expect(d).toMatchObject({ status: 'needs_check', next_attempt_at: null })
    await as(db, 'human', 'select resolve_reply_check($1, false)', [d.id])
    expect((await drafts())[0].status).toBe('failed')
  })
  it('treats a worker that died as unknown, and shuts it out if it returns', async () => {
    await store(found('Hello'))
    await save('Hi')
    const job = await backend.rpc<{ id: string; token: string }>('claim_reply')
    expect(await backend.rpc('claim_reply')).toBeNull()
    await wait()
    await db.q(`update reply_drafts set next_attempt_at = now() - interval '1 second'`)
    await backend.rpc('claim_reply')
    expect((await drafts())[0].status).toBe('needs_check')
    await backend.rpc('claim_reply_check')
    expect(await backend.rpc('finish_reply', { p_reply: job.id, p_token: job.token, p_outcome: 'permanent' })).toBe('stale')
    expect((await drafts())[0].status).toBe('needs_check')
  })
  it('shuts out a slow worker while its replacement is sending the corrected reply', async () => {
    await store(found('Hello'))
    await save('Hi')
    const slow = await backend.rpc<{ id: string; token: string }>('claim_reply')
    await db.q(`update reply_drafts set next_attempt_at = now() - interval '1 second'`)
    await backend.rpc('claim_reply')
    await as(db, 'human', 'select resolve_reply_check($1, false)', [slow.id])
    await save('Hi again', true, (await drafts())[0])
    expect(await backend.rpc('claim_reply')).toMatchObject({ id: slow.id })
    expect(await backend.rpc('finish_reply', { p_reply: slow.id, p_token: slow.token, p_outcome: 'permanent' })).toBe('stale')
    expect((await drafts())[0].status).toBe('sending')
  })
  it('never shows a raw error, which could hold a token', async () => {
    await store(found('Hello'))
    await save('Hi')
    await send({ reply: async () => { throw new Error('https://x/?access_token=abc') } })
    expect((await drafts())[0].last_error).not.toContain('token')
    await db.q(`delete from reply_drafts`)
    await save('Hi')
    await send({ reply: async () => { throw new PlatformError('permanent', 'Comment was deleted.') } })
    expect((await drafts())[0].last_error).toBe('Comment was deleted.')
  })
})

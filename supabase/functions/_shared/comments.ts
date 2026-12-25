import type { Backend } from './backend.ts'
import { PlatformError, type PlatformName } from './platform.ts'

export interface CommentAccount {
  account_id: string
  platform: PlatformName
  is_test: boolean
  platform_account_id: string
}

/** One comment as a platform reports it. `own` marks our account's own comments and replies. */
export interface FoundComment {
  id: string
  parent_id: string | null
  post_id: string
  author_id: string | null
  author_name: string | null
  text: string
  at: string
  own: boolean
}

export interface ReplyJob extends CommentAccount {
  id: string
  token: string
  text: string
  started_at: string
  comment_id: string
  /** Instagram only accepts replies to top-level comments. */
  parent_comment_id: string | null
}

export interface CommentPlatform {
  /** Comments and replies on the account's recent posts. Read-only. */
  recent(account: CommentAccount): Promise<FoundComment[]>
  /** The one irreversible call. */
  reply(job: ReplyJob): Promise<{ replyId: string }>
  /** Looks for a reply whose outcome is unknown. Read-only. */
  findReply(job: ReplyJob): Promise<string | null>
}
export type PickComments = (account: CommentAccount) => CommentPlatform

/**
 * Collects new comments. Only this function knows about polling: a webhook would skip it and
 * pass what it received to `store_comments` in the same shape.
 */
export async function runSync(db: Backend, pick: PickComments, budgetMs = 60_000) {
  const stopAt = Date.now() + budgetMs
  const done = { accounts: 0, comments: 0, failed: 0 }
  while (Date.now() < stopAt) {
    const account = await db.rpc<CommentAccount | null>('claim_comment_sync')
    if (!account) break
    let found: FoundComment[]
    try {
      found = await pick(account).recent(account)
    } catch (e) {
      done.failed++
      const p_error = e instanceof PlatformError ? e.message : 'Could not reach the platform.'
      await db.rpc('comment_sync_failed', { p_account: account.account_id, p_error })
      await lost(db, account, e)
      continue
    }
    done.accounts++
    // In parts, to stay well inside the database's time limit. Our own replies go last, after what they answer.
    found.sort((a, b) => Number(a.own) - Number(b.own) || a.at.localeCompare(b.at))
    // Known before storing, so a comment the owner already answered never gets an automatic reply.
    const answered = new Set(found.flatMap(c => c.own && c.parent_id ? [c.parent_id] : []))
    for (let i = 0; i === 0 || i < found.length; i += 100) {
      const p_comments = found.slice(i, i + 100).map(c => ({ ...c, answered: answered.has(c.id) }))
      done.comments += await db.rpc<number>('store_comments', { p_account: account.account_id, p_comments })
    }
  }
  return done
}

/** Sends approved replies. The database decides what may go out; this only carries it. */
export async function runReplies(db: Backend, pick: PickComments, budgetMs = 60_000) {
  const stopAt = Date.now() + budgetMs
  const done: Record<string, number> = {}
  const count = (k: string) => { done[k] = (done[k] ?? 0) + 1 }

  while (Date.now() < stopAt) {
    const job = await db.rpc<ReplyJob | null>('claim_reply')
    if (!job) break
    const finish = (p_outcome: string, extra: Record<string, unknown> = {}) =>
      db.rpc<string>('finish_reply', { p_reply: job.id, p_token: job.token, p_outcome, ...extra })
    let replyId: string
    try {
      replyId = (await pick(job).reply(job)).replyId
    } catch (e) {
      // Anything that is not a clear refusal may have been sent.
      count(await (e instanceof PlatformError
        ? finish(e.kind === 'reconnect' ? 'permanent' : e.kind, { p_error: e.message }) : finish('unknown')))
      await lost(db, job, e)
      continue
    }
    count(await finish('sent', { p_reply_id: replyId }))
  }
  while (Date.now() < stopAt) {
    const job = await db.rpc<ReplyJob | null>('claim_reply_check')
    if (!job) break
    let replyId: string | null = null
    try {
      replyId = await pick(job).findReply(job)
    } catch {
      console.error('Could not look for reply', job.id)
    }
    count(`checked_${await db.rpc<string>('finish_reply_check', { p_reply: job.id, p_token: job.token, p_reply_id: replyId })}`)
  }
  return done
}

/** Stops using an account whose connection no longer works, until the owner connects it again. */
export async function lost(db: Backend, account: { account_id: string }, e: unknown) {
  if (e instanceof PlatformError && e.kind === 'reconnect') {
    await db.rpc('account_needs_reconnect', { p_account: account.account_id })
  }
}

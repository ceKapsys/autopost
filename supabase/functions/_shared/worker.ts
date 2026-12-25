import type { Backend } from './backend.ts'
import { lost } from './comments.ts'
import { type Job, type Platform, PlatformError } from './platform.ts'

type Outcome = 'published' | 'waiting' | 'temporary' | 'permanent' | 'unknown'
export type Pick = (job: Job) => Platform

/** Does all work that is due, stopping early enough to stay inside the function's time limit. */
export async function runWorker(db: Backend, pick: Pick, budgetMs = 60_000) {
  const stopAt = Date.now() + budgetMs
  const done: Record<string, number> = {}
  const count = (k: string) => { done[k] = (done[k] ?? 0) + 1 }

  while (Date.now() < stopAt) {
    const job = await db.rpc<Job | null>('claim_publish')
    if (!job) break
    count(await publishOne(db, pick, job))
  }
  while (Date.now() < stopAt) {
    const job = await db.rpc<Job | null>('claim_check')
    if (!job) break
    let postId: string | null = null
    try {
      postId = await pick(job).find(job)
    } catch {
      console.error('Could not look for post', job.id)
    }
    count(`checked_${await db.rpc<string>('finish_check', { p_target: job.id, p_token: job.token, p_post_id: postId })}`)
  }
  if (Date.now() < stopAt) {
    const paths = await db.rpc<string[]>('claim_expired_media')
    if (paths.length) {
      await db.deleteFiles(paths)
      await db.rpc('media_files_deleted', { p_paths: paths })
      done.files_deleted = paths.length
    }
  }
  if (Date.now() < stopAt) {
    // What Claude sent: files that were converted since, and files that were never used.
    const old = await db.rpc<{ ids: string[]; inbox: string[]; media: string[] }>('list_old_uploads')
    if (old.ids.length) {
      if (old.inbox.length) await db.deleteFiles(old.inbox, 'inbox')
      if (old.media.length) await db.deleteFiles(old.media)
      await db.rpc('uploads_deleted', { p_ids: old.ids })
      done.uploads_cleared = old.ids.length
    }
  }
  return done
}

async function publishOne(db: Backend, pick: Pick, job: Job): Promise<string> {
  const finish = (p_outcome: Outcome, extra: Record<string, unknown> = {}) =>
    db.rpc<string>('finish_publish', { p_target: job.id, p_token: job.token, p_outcome, ...extra })

  let platform: Platform
  try {
    platform = pick(job)
    const prepared = await platform.prepare(job)
    if (!prepared.ready) {
      return await finish('waiting', { p_container_id: prepared.containerId, p_retry_seconds: prepared.retryInSeconds })
    }
  } catch (e) {
    // Nothing is public yet, so an unclear failure here is safe to retry.
    if (e instanceof PlatformError) {
      const outcome = await finish(e.kind === 'permanent' || e.kind === 'reconnect' ? 'permanent' : 'temporary', { p_error: e.message })
      await lost(db, job, e)
      return outcome
    }
    return finish('temporary', { p_error: 'Could not reach the platform.' })
  }

  // Last check of approval, pause, account and limit. Also marks the point of no return.
  if (!await db.rpc<boolean>('begin_submit', { p_target: job.id, p_token: job.token })) return 'stopped'

  let postId: string
  try {
    postId = (await platform.publish(job)).postId
  } catch (e) {
    // Anything that is not a clear refusal may have been published.
    if (!(e instanceof PlatformError)) return finish('unknown')
    const outcome = await finish(e.kind === 'reconnect' ? 'permanent' : e.kind, { p_error: e.message })
    await lost(db, job, e)
    return outcome
  }
  return finish('published', { p_post_id: postId })
}

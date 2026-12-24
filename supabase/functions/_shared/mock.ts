import type { Backend } from './backend.ts'
import type { CommentPlatform, FoundComment } from './comments.ts'
import { type Job, type Platform, PlatformError } from './platform.ts'

/**
 * Stands in for Facebook and Instagram on test accounts. Words in the post text trigger failures:
 *   [mock:temporary]  clear refusal, may work later
 *   [mock:permanent]  clear refusal
 *   [mock:lost]       published, but the answer never arrives
 *   [mock:silent]     not published, and no answer
 */
export function mockPlatform(db: Backend): Platform {
  return {
    async prepare(job: Job) {
      // Like Instagram, needs a later visit to see whether the media is ready.
      if (job.platform === 'instagram' && !job.container_id) {
        return { ready: false, containerId: `mock-${job.id}`, retryInSeconds: 20 }
      }
      return { ready: true }
    },
    async publish(job) {
      refuse(job.text)
      const postId = await db.rpc<string>('mock_publish', { p_target: job.id, p_body: job.text })
      if (job.text.includes('[mock:lost]')) throw new Error('timeout')
      return { postId }
    },
    find: job => db.rpc<string | null>('mock_find', { p_target: job.id }),
  }
}

/** The same markers work in the text of a reply. */
export function mockComments(db: Backend): CommentPlatform {
  return {
    recent: a => db.rpc<FoundComment[]>('mock_comments', { p_account: a.account_id }),
    async reply(job) {
      refuse(job.text)
      const replyId = await db.rpc<string>('mock_reply', { p_account: job.account_id, p_comment: job.comment_id, p_body: job.text })
      if (job.text.includes('[mock:lost]')) throw new Error('timeout')
      return { replyId }
    },
    findReply: job => db.rpc<string | null>('mock_find_reply', { p_account: job.account_id, p_comment: job.comment_id, p_body: job.text }),
  }
}

function refuse(text: string) {
  if (text.includes('[mock:temporary]')) throw new PlatformError('temporary', 'Test platform: try again later.')
  if (text.includes('[mock:permanent]')) throw new PlatformError('permanent', 'Test platform: refused.')
  if (text.includes('[mock:silent]')) throw new Error('timeout')
}

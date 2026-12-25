import type { Backend } from './backend.ts'
import type { CommentPlatform, PickComments } from './comments.ts'
import { facebook, facebookComments } from './facebook.ts'
import type { Fetch } from './http.ts'
import { instagram, instagramComments } from './instagram.ts'
import { linkedin } from './linkedin.ts'
import { graph } from './meta.ts'
import { mockComments, mockPlatform } from './mock.ts'
import { type Platform, PlatformError } from './platform.ts'
import type { Pick } from './worker.ts'

/** Chooses who carries out a job: the stand-in for test accounts, or the real platform with that account's token. */
export function platforms(db: Backend, metaSecret?: string, fetcher?: Fetch) {
  const token = async (account: string) => {
    const t = await db.rpc<string | null>('get_account_token', { p_account: account })
    if (!t) throw new PlatformError('reconnect', 'This account is not connected. Connect it in Settings, then reschedule this.')
    return t
  }

  // A link that could not be made means that nothing was sent yet, so it is safe to try again.
  const link = (path: string) => db.mediaUrl(path).catch(() => { throw new PlatformError('temporary', 'The photo or video could not be read from storage.') })

  const posts: Pick = job => {
    if (job.is_test) return mockPlatform(db)
    const real = async (): Promise<Platform> => {
      const t = await token(job.account_id)
      if (job.platform === 'linkedin') return linkedin(t, link, fetcher)
      return (job.platform === 'instagram' ? instagram : facebook)(graph(t, metaSecret, fetcher), link)
    }
    return {
      prepare: async j => (await real()).prepare(j),
      // Reading the token is not sending. If only that fails, nothing went out.
      publish: async j => (await real().catch(notSent)).publish(j),
      find: async j => (await real()).find(j),
    }
  }

  const comments: PickComments = account => {
    if (account.is_test) return mockComments(db)
    const real = async (): Promise<CommentPlatform> => {
      if (account.platform === 'linkedin') throw new PlatformError('permanent', 'LinkedIn does not let apps read or answer comments.')
      const g = graph(await token(account.account_id), metaSecret, fetcher)
      return account.platform === 'instagram' ? instagramComments(g) : facebookComments(g)
    }
    return {
      recent: async a => (await real()).recent(a),
      reply: async j => (await real().catch(notSent)).reply(j),
      findReply: async j => (await real()).findReply(j),
    }
  }

  return { posts, comments }
}

function notSent(e: unknown): never {
  if (e instanceof PlatformError) throw e
  throw new PlatformError('temporary', 'The database did not answer.')
}

import type { CommentPlatform, FoundComment } from './comments.ts'
import { isVideo, sameText, sentSince } from './http.ts'
import type { Graph } from './meta.ts'
import { type Job, type Platform, PlatformError, type Prepared } from './platform.ts'

const ALBUM = 'album:' // the parts of an album are being processed; the album itself is not made yet
const wait = (containerId: string, retryInSeconds: number): Prepared => ({ ready: false, containerId, retryInSeconds })

export function instagram(graph: Graph, mediaUrl: (path: string) => Promise<string>): Platform {
  const container = async (job: Job, params: Record<string, string>) =>
    (await graph('POST', `${job.platform_account_id}/media`, params, 40_000)).id as string
  const file = async (m: Job['media'][number], inAlbum = false): Promise<Record<string, string>> => isVideo(m)
    ? { media_type: inAlbum ? 'VIDEO' : 'REELS', video_url: await mediaUrl(m.path) }
    : { image_url: await mediaUrl(m.path), alt_text: m.alt_text }
  const status = (id: string) => graph('GET', id, { fields: 'status_code,status' }) as Promise<{ status_code: string; status?: string }>

  /** True when Instagram has finished with all of them. */
  async function processed(ids: string[]) {
    const all = await Promise.all(ids.map(status))
    const bad = all.find(s => s.status_code === 'ERROR')
    if (bad) throw new PlatformError('permanent', `Instagram could not use this photo or video. ${(bad.status ?? '').slice(0, 200)}`)
    if (all.some(s => s.status_code === 'PUBLISHED')) {
      throw new PlatformError('permanent', 'Instagram says this is already published. Look at the account before you try again.')
    }
    if (all.some(s => s.status_code === 'EXPIRED')) throw new PlatformError('permanent', 'Instagram removed the upload after a day. Reschedule the post to upload it again.')
    return all.every(s => s.status_code === 'FINISHED')
  }

  return {
    async prepare(job) {
      const seconds = job.media.some(isVideo) ? 30 : 5
      if (!job.container_id) {
        if (job.media.length === 1) {
          return wait(await container(job, { ...await file(job.media[0]), caption: job.text }), seconds)
        }
        const parts = await Promise.all(job.media.map(async m => container(job, { ...await file(m, true), is_carousel_item: 'true' })))
        return wait(ALBUM + parts.join(','), seconds)
      }
      if (job.container_id.startsWith(ALBUM)) {
        const parts = job.container_id.slice(ALBUM.length)
        if (!await processed(parts.split(','))) return wait(job.container_id, 30)
        return wait(await container(job, { media_type: 'CAROUSEL', children: parts, caption: job.text }), 5)
      }
      return await processed([job.container_id]) ? { ready: true } : wait(job.container_id, 30)
    },

    async publish(job) {
      return { postId: (await graph('POST', `${job.platform_account_id}/media_publish`, { creation_id: job.container_id! }, 60_000)).id }
    },

    async find(job) {
      if (!job.container_id || (await status(job.container_id)).status_code !== 'PUBLISHED') return null
      const { data } = await graph('GET', `${job.platform_account_id}/media`, { fields: 'id,caption,timestamp', limit: '25' })
      const since = data.filter((m: { timestamp: string }) => sentSince(m.timestamp, job.started_at))
      // It is out for certain, so a single new post can only be this one, even if Instagram changed the caption.
      return (since.find((m: { caption?: string }) => sameText(m.caption, job.text)) ?? (since.length === 1 ? since[0] : null))?.id ?? null
    },
  }
}

interface IgComment {
  id: string; text?: string; timestamp: string; username?: string; hidden?: boolean
  from?: { id: string; username?: string }; replies?: { data: IgComment[] }
}

export function instagramComments(graph: Graph): CommentPlatform {
  const fields = 'id,text,timestamp,username,hidden,from{id,username}'
  return {
    async recent(account) {
      const answer = await graph('GET', account.platform_account_id, {
        fields: `username,media.limit(15){id,comments.limit(50){${fields},replies.limit(50){${fields}}}}`,
      })
      const found = (c: IgComment, post_id: string, parent_id: string | null): FoundComment => {
        const name = c.from?.username ?? c.username ?? null
        return {
          id: c.id, parent_id, post_id, author_id: c.from?.id ?? name, author_name: name, text: c.text ?? '', at: c.timestamp,
          own: name === answer.username,
        }
      }
      return (answer.media?.data ?? []).flatMap((m: { id: string; comments?: { data: IgComment[] } }) =>
        (m.comments?.data ?? []).filter(c => !c.hidden).flatMap(c =>
          [found(c, m.id, null), ...(c.replies?.data ?? []).filter(r => !r.hidden).map(r => found(r, m.id, c.id))]))
    },

    async reply(job) {
      // Instagram only takes answers to the first comment, so an answer to a reply goes there too.
      return { replyId: (await graph('POST', `${job.parent_comment_id ?? job.comment_id}/replies`, { message: job.text })).id }
    },

    async findReply(job) {
      const { username } = await graph('GET', job.platform_account_id, { fields: 'username' })
      const { data } = await graph('GET', `${job.parent_comment_id ?? job.comment_id}/replies`, { fields, limit: '50' })
      return data.find((r: IgComment) => (r.from?.username ?? r.username) === username
        && sentSince(r.timestamp, job.started_at) && sameText(r.text, job.text))?.id ?? null
    },
  }
}

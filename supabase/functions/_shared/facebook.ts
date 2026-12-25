import type { CommentPlatform, FoundComment } from './comments.ts'
import { isVideo, sameText, sentSince } from './http.ts'
import type { Graph } from './meta.ts'
import type { Platform } from './platform.ts'

const POSTS = 15 // recent posts whose comments are read
const LONG = 60_000 // Facebook fetches the video before it answers

export function facebook(graph: Graph, mediaUrl: (path: string) => Promise<string>): Platform {
  return {
    async prepare(job) {
      const photos = job.media.filter(m => !isVideo(m))
      if (!photos.length || job.container_id) return { ready: true }
      // Uploaded without being shown. Facebook removes them after a day if they are never used.
      const ids = await Promise.all(photos.map(async m => (await graph('POST', `${job.platform_account_id}/photos`, {
        url: await mediaUrl(m.path), published: 'false', alt_text_custom: m.alt_text,
      }, LONG)).id as string))
      return { ready: false, containerId: ids.join(','), retryInSeconds: 0 }
    },

    async publish(job) {
      const page = job.platform_account_id
      const video = job.media.find(isVideo)
      if (video) {
        const { id } = await graph('POST', `${page}/videos`, { file_url: await mediaUrl(video.path), description: job.text }, LONG)
        // The post around the video has its own ID, which its comments refer to.
        const post = await graph('GET', id, { fields: 'post_id' }, 10_000).then(v => v.post_id as string | undefined, () => undefined)
        return { postId: !post ? id : post.includes('_') ? post : `${page}_${post}` }
      }
      const photos = Object.fromEntries((job.container_id?.split(',') ?? [])
        .map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]))
      const { id } = await graph('POST', `${page}/feed`, { message: job.text, link: job.link_url ?? undefined, ...photos })
      return { postId: id }
    },

    async find(job) {
      const { data } = await graph('GET', `${job.platform_account_id}/published_posts`, { fields: 'id,message,created_time', limit: '25' })
      return data.find((p: { message?: string; created_time: string }) =>
        sentSince(p.created_time, job.started_at) && sameText(p.message, job.text))?.id ?? null
    },
  }
}

interface FbComment {
  id: string; message?: string; created_time: string; is_hidden?: boolean
  from?: { id: string; name: string }; parent?: { id: string }
}

export function facebookComments(graph: Graph): CommentPlatform {
  return {
    async recent(account) {
      const page = account.platform_account_id
      const { data } = await graph('GET', `${page}/published_posts`, {
        fields: `id,comments.filter(stream).order(reverse_chronological).limit(50){id,message,created_time,is_hidden,from,parent{id}}`,
        limit: String(POSTS),
      })
      return data.flatMap((post: { id: string; comments?: { data: FbComment[] } }) =>
        (post.comments?.data ?? []).filter(c => !c.is_hidden).map((c): FoundComment => ({
          id: c.id, parent_id: c.parent?.id ?? null, post_id: post.id,
          author_id: c.from?.id ?? null, author_name: c.from?.name ?? null,
          text: c.message ?? '', at: c.created_time, own: c.from?.id === page,
        })))
    },

    async reply(job) {
      return { replyId: (await graph('POST', `${job.comment_id}/comments`, { message: job.text })).id }
    },

    async findReply(job) {
      // Facebook puts an answer to a reply next to it, under the first comment.
      for (const id of new Set([job.comment_id, job.parent_comment_id ?? job.comment_id])) {
        const { data } = await graph('GET', `${id}/comments`, {
          fields: 'id,message,created_time,from', filter: 'stream', order: 'reverse_chronological', limit: '50',
        })
        const found = data.find((c: FbComment) => c.from?.id === job.platform_account_id
          && sentSince(c.created_time, job.started_at) && sameText(c.message, job.text))
        if (found) return found.id
      }
      return null
    },
  }
}

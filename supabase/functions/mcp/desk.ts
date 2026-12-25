import { type Rpc, ToolError } from '../_shared/rpc.ts'
import { download } from './fetch.ts'
import type { Files } from './files.ts'
import { type Codecs, prepare } from './media.ts'

interface Started { already_added: boolean; upload_id: string; inbox_path: string | null; media_path: string }

/** Takes in photos and videos. The database decides at each step; this only moves and converts files. */
export interface Desk {
  uploadLink(post: string, type: string): Promise<unknown>
  add(post: string, from: { upload_id?: string; url?: string }, description: string, crop: boolean): Promise<unknown>
}

// One file at a time: two large pictures at once would not fit in the function's memory.
let last: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work)
  last = mine.catch(() => {})
  return mine
}

export function makeDesk(rpc: Rpc, files: Files, site: string, codecs: () => Promise<Codecs>, get: typeof fetch = fetch): Desk {
  return {
    async uploadLink(post, type) {
      const { upload_id, path } = await rpc('mcp_start_upload', { p_post: post }) as { upload_id: string; path: string }
      const link = `${site}/storage/v1${await files.signUpload(path)}`
      return {
        upload_id, link, valid_for: '2 hours, one file',
        command: `curl --fail-with-body -T 'FILE' -H 'content-type: ${type}' '${link}'`,
        next: 'Replace FILE with the path of the file, run the command, then call add_media with this upload_id. If your computer cannot reach ' +
          `${new URL(site).host}, the owner can allow that address in Claude's network settings, or you can use a file with a public address.`,
      }
    },

    add: (post, from, description, crop) => inTurn(async () => {
      const start = await rpc('mcp_start_media', { p_post: post, p_upload: from.upload_id ?? null, p_source: from.url ?? null }) as Started
      if (start.already_added) return start
      const file = start.inbox_path ? await files.readInbox(start.inbox_path) : await download(from.url!, get)
      if (!file.length) throw new ToolError('The file is empty.')
      const ready = await prepare(file, crop, codecs)
      await files.storeMedia(`${start.media_path}.${ready.video ? 'mp4' : 'jpg'}`, ready.file, ready.video ? 'video/mp4' : 'image/jpeg')
      return await rpc('mcp_finish_media', {
        p_upload: start.upload_id, p_video: ready.video, p_alt_text: description, p_width: ready.width, p_height: ready.height,
      })
    }),
  }
}

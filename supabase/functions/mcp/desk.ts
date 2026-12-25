import { MEDIA_LIMITS } from '../_shared/limits.ts'
import { BadFile, type Rpc, ToolError } from '../_shared/rpc.ts'
import { checkAddress, download, type Resolve, resolveName } from './fetch.ts'
import type { Files } from './files.ts'
import { type Codecs, prepare } from './media.ts'

/** A file as the database describes it to Claude. */
type Media = { media_id: string; status: 'pending' | 'ready' | 'rejected' | 'deleted' } & Record<string, unknown>
/** What is needed to take in a file that is still pending. */
interface Work { media_id: string; name: string; mime_type: string | null; size_bytes: number | null; sha256: string | null; crop: boolean }
interface Answer { already_existed?: boolean; media: Media; work: Work | null }

export interface NewUpload { brand: string; key: string; filename: string; mime: string; size: number; sha256: string | null; crop: boolean }
export interface NewImport { brand: string; key: string; url: string; filename: string | null; crop: boolean }

/** Takes in photos and videos. The database decides at each step; this only moves, checks and converts files. */
export interface Desk {
  request(file: NewUpload): Promise<unknown>
  confirm(media: string): Promise<unknown>
  bringIn(file: NewImport): Promise<unknown>
  /** Turns each "preview_path" in an answer into a link that works for an hour. */
  show<T>(answer: T): Promise<T>
}

const MOST_PREVIEWS = 40 // each link is about 400 characters long

// One file at a time: two large pictures at once would not fit in the function's memory.
let last: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work)
  last = mine.catch(() => {})
  return mine
}

const hex = async (file: Uint8Array) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', file as BufferSource))].map(b => b.toString(16).padStart(2, '0')).join('')

/** Where a file that needs no more work stands, and what to do now. */
function settled(media: Media, extra: Record<string, unknown> = {}) {
  if (media.status === 'pending') {
    throw new ToolError('That idempotency_key belongs to an older file that never arrived. Use a new one.')
  }
  return {
    ...media, ...extra, next: media.status === 'ready'
      ? 'Attach it: put this media_id in the media list of a version, with create_post_draft or update_post_draft.'
      : media.status === 'deleted' ? 'This file was deleted. Add it again with a new idempotency_key.'
      : 'Correct the file, then start again with a new idempotency_key.',
  }
}

export function makeDesk(
  rpc: Rpc, files: Files, site: string, codecs: () => Promise<Codecs>, get: typeof fetch = fetch, resolve: Resolve = resolveName,
): Desk {
  const refuse = async (id: string, e: BadFile) => settled(await rpc('mcp_reject_media', { p_media: id, p_reason: e.message }) as Media)

  /** Checks the file itself, stores what the platforms will get, and marks it ready, or refused with the reason. */
  async function take(work: Work, file: Uint8Array) {
    let ready
    const sha256 = await hex(file)
    try {
      if (!file.length) throw new BadFile('The file is empty.')
      if (work.size_bytes !== null && work.size_bytes !== file.length) {
        throw new BadFile(`The file that arrived has ${file.length} bytes, but size_bytes said ${work.size_bytes}. It may have been cut off on the way.`)
      }
      if (work.sha256 && work.sha256 !== sha256) throw new BadFile('The file that arrived is not the one that was announced: its sha256 is different.')
      ready = await prepare(file, work.crop, codecs)
    } catch (e) {
      if (e instanceof BadFile) return refuse(work.media_id, e)
      throw e
    }
    await files.storeMedia(`${work.name}.${ENDINGS[ready.mime]}`, ready.file, ready.mime)
    return settled(await rpc('mcp_finish_media', {
      p_media: work.media_id, p_mime: ready.mime, p_size: ready.file.length, p_sha256: sha256,
      p_width: ready.width, p_height: ready.height, p_duration_ms: ready.durationMs,
    }) as Media)
  }

  return {
    async request(f) {
      const { already_existed, media, work } = await rpc('mcp_request_upload', {
        p_brand: f.brand, p_key: f.key, p_filename: f.filename, p_mime: f.mime, p_size: f.size, p_sha256: f.sha256, p_crop: f.crop,
      }) as Answer
      if (!work) return settled(media, { already_existed })
      if (work.size_bytes !== f.size || work.mime_type !== f.mime) {
        throw new ToolError('That idempotency_key was used for another file. Use a new one.')
      }
      const expires = new Date(Date.now() + MEDIA_LIMITS.link_hours * 3600_000).toISOString()
      const upload_url = `${site}/storage/v1${await files.signUpload(work.name)}`
      return {
        media_id: media.media_id, status: 'pending', already_existed, method: 'PUT', upload_url,
        headers: { 'content-type': f.mime }, expires_at: expires,
        command: `curl --fail-with-body -T 'FILE' -H 'content-type: ${f.mime}' '${upload_url}'`,
        next: 'Send the file itself, not a form: replace FILE with its path and run the command. Then call confirm_media_upload with this ' +
          'media_id. The link takes one file, once: if it answers that the file already exists, just confirm. If your computer cannot reach ' +
          `${new URL(site).host}, the owner can allow that address in Claude's network settings, or use import_media_from_url for a file with a public address.`,
      }
    },

    confirm: media => inTurn(async () => {
      const { media: now, work } = await rpc('mcp_open_upload', { p_media: media }) as Answer
      if (!work) return settled(now)
      let file: Uint8Array
      try { file = await files.readInbox(work.name) } catch (e) {
        if (e instanceof BadFile) return refuse(work.media_id, e)
        throw e
      }
      return take(work, file)
    }),

    bringIn: f => inTurn(async () => {
      const url = checkAddress(f.url).href
      const { media, work } = await rpc('mcp_start_import', {
        p_brand: f.brand, p_key: f.key, p_url: url, p_filename: f.filename, p_crop: f.crop,
      }) as Answer
      if (!work) return settled(media, { already_existed: true })
      let file: Uint8Array
      try { file = await download(url, get, resolve) } catch (e) {
        if (e instanceof BadFile) return refuse(work.media_id, e)
        throw e // may work later, with the same key
      }
      return take(work, file)
    }),

    async show(answer) {
      const found: { preview_path?: string | null; preview_url?: string | null }[] = []
      const walk = (x: unknown) => {
        if (!x || typeof x !== 'object') return
        if ('preview_path' in x) found.push(x as typeof found[number])
        Object.values(x).forEach(walk)
      }
      walk(answer)
      const paths = [...new Set(found.flatMap(m => m.preview_path ?? []))].slice(0, MOST_PREVIEWS)
      // An answer without pictures is better than none.
      const links = !paths.length ? {} : await files.signPreviews(paths).catch(e => {
        console.error('Previews:', (e as Error).message)
        return {} as Record<string, string>
      })
      for (const m of found) {
        const link = m.preview_path && links[m.preview_path]
        delete m.preview_path
        m.preview_url = link ? `${site}/storage/v1${link}` : null
      }
      return answer
    },
  }
}

const ENDINGS = { 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'video/quicktime': 'mov' }

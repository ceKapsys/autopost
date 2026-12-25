import { clean, type Fetch, isVideo, send } from './http.ts'
import { type Job, type Platform, PlatformError } from './platform.ts'

/** LinkedIn retires a version after about a year and then answers 426. docs/LIMITS.md says when to raise this. */
export const LINKEDIN_VERSION = '202611'
const API = 'https://api.linkedin.com/rest'
const PART = 4 * 1024 * 1024
const UPLOAD_TIME = 60_000 // the function itself is stopped after 150 seconds

/**
 * Posts to the owner's own LinkedIn profile, only after the owner pressed "Post now" (see the migration
 * "connections"). LinkedIn does not let this kind of app read posts or comments back, so `find` never finds one
 * and the owner settles an unclear outcome.
 */
export function linkedin(token: string, mediaUrl: (path: string) => Promise<string>, fetcher: Fetch = fetch): Platform {
  async function api(method: 'GET' | 'POST', path: string, body?: unknown) {
    const res = await send(fetcher, 'LinkedIn', `${API}/${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        authorization: `Bearer ${token}`, 'content-type': 'application/json',
        'linkedin-version': LINKEDIN_VERSION, 'x-restli-protocol-version': '2.0.0',
      },
    }, 30_000)
    if (!res.ok) throw linkedinError(res.status, (await res.json().catch(() => ({}))).message, [token])
    return res
  }
  // deno-lint-ignore no-explicit-any
  const value = async (path: string, body: unknown): Promise<any> => (await (await api('POST', path, body)).json()).value

  /** Sends bytes to the address LinkedIn gave. The token goes along only to LinkedIn itself. */
  async function put(address: string, bytes: Uint8Array<ArrayBuffer>, type: string) {
    const { protocol, hostname } = new URL(address)
    const own = protocol === 'https:' && (hostname === 'www.linkedin.com' || hostname === 'api.linkedin.com')
    const res = await send(fetcher, 'LinkedIn', address, {
      method: 'PUT', body: bytes, headers: { 'content-type': type, ...(own && { authorization: `Bearer ${token}` }) },
    }, 20_000)
    if (!res.ok) throw new PlatformError('temporary', `LinkedIn did not take the file (${res.status}).`)
    return res.headers.get('etag') ?? ''
  }

  async function upload(owner: string, m: Job['media'][number], stopAt: number): Promise<string> {
    const inTime = () => { if (Date.now() > stopAt) throw new PlatformError('temporary', 'Uploading to LinkedIn took too long.') }
    inTime()
    const file = await send(fetcher, 'Storage', await mediaUrl(m.path), {}, 30_000)
    if (!file.ok) throw new PlatformError('temporary', 'The photo or video could not be read from storage.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (!isVideo(m)) {
      const { uploadUrl, image } = await value('images?action=initializeUpload', { initializeUploadRequest: { owner } })
      await put(uploadUrl, bytes, m.mime_type)
      return image
    }
    const { video, uploadToken, uploadInstructions } = await value('videos?action=initializeUpload', {
      initializeUploadRequest: { owner, fileSizeBytes: bytes.length, uploadCaptions: false, uploadThumbnail: false },
    })
    const uploadedPartIds: string[] = []
    // LinkedIn says which bytes go where, in parts of 4 MB.
    for (const part of uploadInstructions as { uploadUrl: string; firstByte: number; lastByte: number }[]) {
      inTime()
      if (part.lastByte - part.firstByte >= PART) throw new PlatformError('permanent', 'LinkedIn asked for an upload this version does not know.')
      uploadedPartIds.push(await put(part.uploadUrl, bytes.subarray(part.firstByte, part.lastByte + 1), 'application/octet-stream'))
    }
    await api('POST', 'videos?action=finalizeUpload', { finalizeUploadRequest: { video, uploadToken, uploadedPartIds } })
    return video
  }

  async function processed(urn: string) {
    const kind = urn.startsWith('urn:li:video:') ? 'videos' : 'images'
    let status: string
    try {
      status = (await (await api('GET', `${kind}/${encodeURIComponent(urn)}`)).json()).status
    } catch (e) {
      // Not every app may ask this. Then posting itself will tell.
      if (e instanceof PlatformError && e.kind === 'permanent') return true
      throw e
    }
    if (status === 'PROCESSING_FAILED') throw new PlatformError('permanent', 'LinkedIn could not use this photo or video.')
    return status === 'AVAILABLE'
  }

  return {
    async prepare(job) {
      if (!job.media.length) return { ready: true }
      if (!job.container_id) {
        const owner = `urn:li:person:${job.platform_account_id}`
        const stopAt = Date.now() + UPLOAD_TIME
        const urns = []
        for (const m of job.media) urns.push(await upload(owner, m, stopAt)) // one by one, to stay small in memory
        return { ready: false, containerId: urns.join(','), retryInSeconds: job.media.some(isVideo) ? 15 : 3 }
      }
      const done = await Promise.all(job.container_id.split(',').map(processed))
      return done.every(Boolean) ? { ready: true } : { ready: false, containerId: job.container_id, retryInSeconds: 15 }
    },

    async publish(job) {
      const media = (job.container_id?.split(',') ?? []).map((id, i) => {
        const { alt_text } = job.media[i]
        return { id, ...(alt_text && !isVideo(job.media[i]) && { altText: alt_text }) }
      })
      const res = await api('POST', 'posts', {
        author: `urn:li:person:${job.platform_account_id}`,
        commentary: littleText(job.text),
        visibility: 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(media.length === 1 && { content: { media: media[0] } }),
        ...(media.length > 1 && { content: { multiImage: { images: media } } }),
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
      })
      const postId = res.headers.get('x-restli-id') ?? res.headers.get('x-linkedin-id')
      if (!postId) throw new PlatformError('unknown', 'LinkedIn did not say which post it made.')
      return { postId }
    },

    find: () => Promise.resolve(null),
  }
}

/** LinkedIn reads some characters as commands. Left alone, one bracket can cut off the rest of a post. */
export function littleText(text: string): string {
  const escape = (s: string) => s.replace(/[|{}@[\]()<>#\\*_~]/g, '\\$&')
  // A hashtag needs a letter, so "#1" stays plain text. Letters include Bangla and its vowel signs.
  // Web addresses are matched first, so that a "#" inside one stays part of it.
  const tag = /https?:\/\/\S+|(?<![\p{L}\p{M}\p{N}_])#(?=[\p{N}_]*\p{L})([\p{L}\p{M}\p{N}_]+)/gu
  let out = '', from = 0
  for (const m of text.matchAll(tag)) {
    if (!m[1]) continue
    out += `${escape(text.slice(from, m.index))}{hashtag|\\#|${escape(m[1])}}`
    from = m.index + m[0].length
  }
  return out + escape(text.slice(from))
}

export function linkedinError(status: number, message: unknown, secrets: string[]): PlatformError {
  const said = clean(message, secrets)
  if (status === 401) return new PlatformError('reconnect', 'LinkedIn no longer accepts this connection. Connect it again in Settings, then reschedule this.')
  if (status === 429) return new PlatformError('temporary', 'LinkedIn\'s limit for today is reached.')
  if (status === 426) return new PlatformError('permanent', 'LinkedIn retired the version this app uses. The app needs an update.')
  if (status >= 500) return new PlatformError('unknown', `LinkedIn had a problem of its own (${status}).`)
  return new PlatformError('permanent', `LinkedIn refused this: ${said || `error ${status}`}`)
}

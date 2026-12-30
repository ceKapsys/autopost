import { clean, type Fetch, isVideo, send } from './http.ts'
import { type Platform, PlatformError } from './platform.ts'

const API = 'https://www.googleapis.com/youtube/v3/videos'
const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'

/** The app the owner made in Google Cloud. docs/YOUTUBE_SETUP.md explains it. */
export interface GoogleKeys { id?: string; secret?: string }

/** YouTube has a title and a description where the others have one text. The first line is the title. */
export function youtubeParts(text: string): { title: string; description: string } {
  const body = text.trim()
  const end = body.indexOf('\n')
  return end < 0 ? { title: body, description: '' } : { title: body.slice(0, end).trimEnd(), description: body.slice(end).trim() }
}

/** Asks Google for tokens, with a code from a sign-in or with the lasting token kept from one. */
export async function googleToken(fetcher: Fetch, keys: Required<GoogleKeys>, ask: Record<string, string>) {
  const res = await send(fetcher, 'Google', 'https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams({ ...ask, client_id: keys.id, client_secret: keys.secret }),
  }, 10_000)
  return { status: res.status, body: await res.json().catch(() => null) }
}

/**
 * Posts to the owner's own YouTube channel. The file goes up as a private video, which nobody else can see. Publishing
 * only makes that video public. Doing so twice changes nothing, so an unclear answer is safe to try again.
 */
export function youtube(refreshToken: string, keys: GoogleKeys, mediaUrl: (path: string) => Promise<string>, fetcher: Fetch = fetch): Platform {
  /** A token that works for an hour, made from the lasting one. */
  async function access(): Promise<string> {
    const { id, secret } = keys
    if (!id || !secret) throw new PlatformError('permanent', 'YouTube is not set up yet. See docs/YOUTUBE_SETUP.md.')
    const { status, body } = await googleToken(fetcher, { id, secret }, { grant_type: 'refresh_token', refresh_token: refreshToken })
    if (body?.access_token) return body.access_token
    if (body?.error === 'invalid_grant') throw new PlatformError('reconnect', RECONNECT)
    if (status >= 500 || status === 429) throw new PlatformError('temporary', `Google had a problem of its own (${status}).`)
    throw new PlatformError('permanent', `Google refused this: ${clean(body?.error_description ?? body?.error, [refreshToken, secret]) || `error ${status}`}`)
  }

  async function ask(token: string, url: string, init: RequestInit = {}, timeoutMs = 20_000) {
    const res = await send(fetcher, 'YouTube', url, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } }, timeoutMs)
    if (!res.ok) throw youtubeError(res.status, (await res.json().catch(() => null))?.error, [token, refreshToken])
    return res
  }

  // deno-lint-ignore no-explicit-any
  async function look(token: string, id: string): Promise<any> {
    return (await (await ask(token, `${API}?${new URLSearchParams({ part: 'status', id })}`)).json()).items?.[0]?.status
  }

  return {
    async prepare(job) {
      if (job.container_id) {
        const s = await look(await access(), job.container_id)
        if (!s) throw new PlatformError('permanent', 'The video is no longer on YouTube. Schedule this again to send it again.')
        if (s.uploadStatus === 'processed') return { ready: true }
        if (s.uploadStatus !== 'uploaded') {
          const why = REASONS[s.failureReason ?? s.rejectionReason] ?? s.failureReason ?? s.rejectionReason ?? s.uploadStatus
          throw new PlatformError('permanent', `YouTube could not use this video: ${why}.`)
        }
        return { ready: false, containerId: job.container_id, retryInSeconds: 30 }
      }

      const video = job.media[0]
      if (job.media.length !== 1 || !isVideo(video)) throw new PlatformError('permanent', 'YouTube takes one video and no photos.')
      const file = await send(fetcher, 'Storage', await mediaUrl(video.path), {}, 20_000)
      if (!file.ok) throw new PlatformError('temporary', 'The video could not be read from storage.')
      const bytes = new Uint8Array(await file.arrayBuffer())
      const token = await access()
      // Whether it is made for children, and whether AI made it, is for the owner to say. YouTube uses the channel's own setting.
      const begun = await ask(token, UPLOAD, {
        method: 'POST', body: JSON.stringify({ snippet: youtubeParts(job.text), status: { privacyStatus: 'private' } }),
        headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': video.mime_type, 'x-upload-content-length': String(bytes.length) },
      }, 10_000)
      const to = begun.headers.get('location') ?? ''
      if (!/^https:\/\/[a-z0-9-]+\.googleapis\.com\//.test(to)) throw new PlatformError('permanent', 'YouTube asked for an upload this version does not know.')
      const { id } = await (await ask(token, to, { method: 'PUT', body: bytes, headers: { 'content-type': video.mime_type } }, 50_000)).json()
      if (!id) throw new PlatformError('temporary', 'YouTube did not say which video it made.')
      return { ready: false, containerId: id, retryInSeconds: 30 }
    },

    async publish(job) {
      const id = job.container_id!
      try {
        const res = await ask(await access(), `${API}?part=status`, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          // What is left out here is switched off, except the answers about children and AI, which stay as they are.
          body: JSON.stringify({ id, status: { privacyStatus: 'public', embeddable: true, publicStatsViewable: true, license: 'youtube' } }),
        })
        const now = (await res.json()).status?.privacyStatus
        if (now !== 'public') throw new PlatformError('permanent', `YouTube left the video ${now ?? 'as it was'}. Look at it in YouTube Studio.`)
      } catch (e) {
        if (e instanceof PlatformError && e.kind !== 'unknown') throw e
        throw new PlatformError('temporary', 'YouTube did not answer.')
      }
      return { postId: id }
    },

    async find(job) {
      if (!job.container_id) return null
      return (await look(await access(), job.container_id))?.privacyStatus === 'public' ? job.container_id : null
    },
  }
}

const RECONNECT = 'YouTube no longer accepts this connection. Connect it again in Settings, then reschedule this.'
const REASONS: Record<string, string> = {
  conversion: 'it could not be converted', invalidFile: 'the file is not a video it can read', emptyFile: 'the file is empty', tooSmall: 'the file is too small',
  codec: 'it does not know the video format', uploadAborted: 'the upload was cut off', copyright: 'a copyright claim', duplicate: 'the same video is already there',
  inappropriate: 'it breaks the community guidelines', length: 'it is too long for this channel', termsOfUse: 'it breaks the terms of use',
}

export function youtubeError(status: number, error: { message?: unknown; errors?: { reason?: string }[] } | null | undefined, secrets: string[]): PlatformError {
  const reason = error?.errors?.[0]?.reason ?? ''
  if (reason === 'youtubeSignupRequired') return new PlatformError('permanent', 'This Google account has no YouTube channel.')
  if (status === 401 || reason === 'insufficientPermissions') return new PlatformError('reconnect', RECONNECT)
  if (status === 429 || /quota|limitexceeded/i.test(reason)) return new PlatformError('temporary', 'YouTube\'s limit for today is reached.')
  if (status >= 500) return new PlatformError('unknown', `YouTube had a problem of its own (${status}).`)
  return new PlatformError('permanent', `YouTube refused this: ${clean(error?.message, secrets) || `error ${status}`}`)
}

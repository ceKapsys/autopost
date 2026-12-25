import { PREVIEW_SECONDS } from '../_shared/limits.ts'
import { ToolError } from '../_shared/rpc.ts'
import { readAll } from './fetch.ts'

/** Stored files, reached with Claude's own token. The rules in the database decide which places it may use. */
export interface Files {
  /** The path and token of a link that accepts one file. */
  signUpload(name: string): Promise<string>
  readInbox(name: string): Promise<Uint8Array>
  storeMedia(path: string, file: Uint8Array, mime: string): Promise<void>
  /** Links that show stored files for an hour, by path. A file that is gone is left out. */
  signPreviews(paths: string[]): Promise<Record<string, string>>
}

export function supabaseFiles(url: string, publishableKey: string): (token: string) => Files {
  return token => {
    const call = (method: string, path: string, body?: Uint8Array | string, type = 'application/json') =>
      fetch(`${url}/storage/v1/object/${path}`, {
        method, body: body as BodyInit | undefined, signal: AbortSignal.timeout(60_000),
        headers: { apikey: publishableKey, authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': type }) },
      })
    return {
      async signUpload(name) {
        const res = await call('POST', `upload/sign/inbox/${name}`, '{}')
        if (!res.ok) throw new Error(`signing an upload answered ${res.status}`)
        return (await res.json() as { url: string }).url
      },
      async readInbox(name) {
        const res = await call('GET', `authenticated/inbox/${name}`)
        if (res.status === 400 || res.status === 404) {
          await res.body?.cancel()
          throw new ToolError('No file has arrived for this media_id yet. PUT it to the upload_url from request_media_upload first.')
        }
        if (!res.ok) throw new Error(`reading an upload answered ${res.status}`)
        return readAll(res)
      },
      async storeMedia(path, file, mime) {
        const res = await call('POST', `media/${path}`, file, mime)
        const answer = await res.json().catch(() => ({})) as { statusCode?: string | number }
        // An earlier try got this far and then stopped. The database compares what is there before it accepts it.
        if (!res.ok && res.status !== 409 && String(answer.statusCode) !== '409') throw new Error(`storing a file answered ${res.status}`)
      },
      async signPreviews(paths) {
        const res = await call('POST', 'sign/media', JSON.stringify({ expiresIn: PREVIEW_SECONDS, paths }))
        if (!res.ok) throw new Error(`signing previews answered ${res.status}`)
        const all = await res.json() as { path: string; signedURL: string | null }[]
        return Object.fromEntries(all.filter(f => f.signedURL).map(f => [f.path, f.signedURL!]))
      },
    }
  }
}

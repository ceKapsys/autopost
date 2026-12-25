import { ToolError } from '../_shared/rpc.ts'
import { readAll } from './fetch.ts'

/** Stored files, reached with Claude's own token. The rules in the database decide which places it may use. */
export interface Files {
  /** The path and token of a link that accepts one file. */
  signUpload(path: string): Promise<string>
  readInbox(path: string): Promise<Uint8Array>
  storeMedia(path: string, file: Uint8Array, mime: string): Promise<void>
}

export function supabaseFiles(url: string, publishableKey: string): (token: string) => Files {
  return token => {
    const call = (method: string, path: string, body?: Uint8Array | string, type = 'application/json') =>
      fetch(`${url}/storage/v1/object/${path}`, {
        method, body: body as BodyInit | undefined, signal: AbortSignal.timeout(60_000),
        headers: { apikey: publishableKey, authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': type }) },
      })
    return {
      async signUpload(path) {
        const res = await call('POST', `upload/sign/inbox/${path}`, '{}')
        if (!res.ok) throw new Error(`signing an upload answered ${res.status}`)
        return (await res.json() as { url: string }).url
      },
      async readInbox(path) {
        const res = await call('GET', `authenticated/inbox/${path}`)
        if (res.status === 400 || res.status === 404) {
          await res.body?.cancel()
          throw new ToolError('No file has arrived for this upload_id. Send it with the command from create_upload_link first.')
        }
        if (!res.ok) throw new Error(`reading an upload answered ${res.status}`)
        return readAll(res)
      },
      async storeMedia(path, file, mime) {
        const res = await call('POST', `media/${path}`, file, mime)
        if (!res.ok) throw new Error(`storing a file answered ${res.status}`)
        await res.body?.cancel()
      },
    }
  }
}

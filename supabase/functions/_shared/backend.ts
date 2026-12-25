import { PLATFORM_SECONDS } from './limits.ts'

/** What a worker needs from Supabase. Tests supply their own. */
export interface Backend {
  rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T>
  /** Deletes files of the bucket "media", or of the one named. */
  deleteFiles(paths: string[], bucket?: 'media' | 'inbox'): Promise<void>
  /** A link that opens one stored photo or video for 6 hours. The platforms fetch it from there. */
  mediaUrl(path: string): Promise<string>
}

export function supabaseBackend(url: string, secretKey: string): Backend {
  const call = async (method: string, path: string, body: unknown) => {
    const res = await fetch(url + path, {
      method,
      headers: { apikey: secretKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) throw new Error(`${path} answered ${res.status}`)
    const text = await res.text()
    return text ? JSON.parse(text) : null
  }
  return {
    rpc: (fn, args = {}) => call('POST', `/rest/v1/rpc/${fn}`, args),
    deleteFiles: async (paths, bucket = 'media') => { await call('DELETE', `/storage/v1/object/${bucket}`, { prefixes: paths }) },
    mediaUrl: async path => {
      const { signedURL } = await call('POST', `/storage/v1/object/sign/media/${path}`, { expiresIn: PLATFORM_SECONDS })
      return `${url}/storage/v1${signedURL}`
    },
  }
}

import { clean, type Fetch, send } from './http.ts'
import { PlatformError } from './platform.ts'

/** Meta supports each version for about two years. docs/LIMITS.md says when to raise this. */
export const GRAPH_VERSION = 'v27.0'
export const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`

export type Params = Record<string, string | undefined>
// deno-lint-ignore no-explicit-any
export type Graph = (method: 'GET' | 'POST', path: string, params?: Params, timeoutMs?: number) => Promise<any>

/** Calls Facebook and Instagram as one account. The token travels in a header, never in an address. */
export function graph(token: string, appSecret: string | undefined, fetcher: Fetch = fetch): Graph {
  return async (method, path, params = {}, timeoutMs = 30_000) => {
    const url = new URL(`${GRAPH}/${path}`)
    const form = new URLSearchParams(Object.entries(params).flatMap(([k, v]) => v === undefined || v === '' ? [] : [[k, v]]))
    if (method === 'GET') url.search = form.toString()
    // Proves that the call comes from our server, so a leaked token alone is not enough.
    if (appSecret) url.searchParams.set('appsecret_proof', await hmac(token, appSecret))
    const res = await send(fetcher, 'Meta', url, {
      method, headers: { authorization: `Bearer ${token}` }, ...(method === 'POST' && { body: form }),
    }, timeoutMs)
    const body = await res.json().catch(() => null)
    if (res.ok && body && !body.error) return body
    throw graphError(res.status, body?.error, [token, appSecret])
  }
}

async function hmac(message: string, secret: string) {
  const bytes = (s: string) => new TextEncoder().encode(s)
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(message)))].map(b => b.toString(16).padStart(2, '0')).join('')
}

interface GraphProblem {
  code?: number; error_subcode?: number; is_transient?: boolean
  message?: string; error_user_title?: string; error_user_msg?: string
}

/** Sorts Meta's error codes into what to do next. Sources: docs/LIMITS.md, "Meta". */
export function graphError(status: number, e: GraphProblem | undefined, secrets: (string | undefined)[]): PlatformError {
  if (!e?.code) return new PlatformError('unknown', `Meta answered ${status} without a reason.`)
  const said = clean(e.error_user_msg || e.message, secrets)
  const sub = e.error_subcode
  if (e.code === 190 || e.code === 102) {
    return new PlatformError('reconnect', 'Meta no longer accepts this connection. Connect the account again in Settings, then reschedule this.')
  }
  if (sub === 2207051) return new PlatformError('permanent', `Instagram blocked this as possible spam. Wait before posting again. ${said}`)
  if (sub === 2207042) return new PlatformError('temporary', 'Instagram\'s limit for posts in 24 hours is reached.')
  if (e.code === 9007 || sub === 2207027) return new PlatformError('temporary', 'Instagram is still processing the media.')
  // Meta did not finish, and does not say how far it came.
  if ([-1, 1, 2].includes(e.code) || sub === 2207001) return new PlatformError('unknown', `Meta had a problem of its own. ${said}`)
  if ([4, 17, 32, 341, 368, 613].includes(e.code) || (e.code >= 80000 && e.code < 80100)) {
    return new PlatformError('temporary', `Meta asks us to slow down. ${said}`)
  }
  if (e.is_transient || status >= 500) return new PlatformError('unknown', `Meta had a problem of its own. ${said}`)
  if (e.code === 10 || (e.code >= 200 && e.code < 300)) {
    return new PlatformError('permanent', `Meta did not allow this. Connect the account again and allow every permission. ${said}`)
  }
  return new PlatformError('permanent', `Meta refused this: ${said || `error ${e.code}`}`)
}

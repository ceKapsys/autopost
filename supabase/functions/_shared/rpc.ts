/** Calls one database function as the person or connector a token belongs to. The database checks it every time. */
export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<unknown>

/** An error whose message was written for Claude or the owner to read. */
export class ToolError extends Error {}

/** The file itself is the problem, so sending the same one again will not help. */
export class BadFile extends ToolError {}

/** The database refused the token itself. */
export class BadToken extends Error {}

export function supabaseRpc(url: string, publishableKey: string): (token: string) => Rpc {
  return token => async (fn, args = {}) => {
    const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: publishableKey, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(15_000),
    })
    if (res.ok) return await res.json()
    const e = await res.json().catch(() => ({})) as { code?: string; message?: string }
    if (res.status === 401) throw new BadToken('The sign-in has expired.')
    throw databaseError(e.code, e.message)
  }
}

/** Our own messages use P0001 and P0002. Anything else may contain data, so only its code is kept. */
export function databaseError(code?: string, message?: string): Error {
  if ((code === 'P0001' || code === 'P0002') && message) return new ToolError(message)
  if (code === '42501') return new ToolError('Not allowed.')
  if (code?.startsWith('22') || code?.startsWith('23')) return new ToolError('One of the values is not valid.')
  return new Error(`database answered ${code ?? 'without a code'}`)
}

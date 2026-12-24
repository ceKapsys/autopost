import { createMcpHandler, originValidationResponse } from '@modelcontextprotocol/server'
import { buildServer, type Rpc, ToolError } from './tools.ts'

const METADATA = '/oauth-protected-resource'

/** Raised by an Rpc when the database refuses the token itself. */
export class BadToken extends Error {}

/**
 * The address Claude connects to. It holds no key of its own: each request must carry the owner's token
 * for Claude, which is passed on to the database, and the database decides.
 */
export function mcpEndpoint(rpcFor: (token: string) => Rpc, siteUrl: (req: Request) => string) {
  const handler = createMcpHandler(ctx => buildServer(rpcFor(ctx.authInfo!.token)), {
    maxRequestBodySize: 1024 * 1024, onerror: e => console.error('MCP:', e.message),
  })

  return async (req: Request): Promise<Response> => {
    // Claude's servers send no Origin. A web page on another site has no business here.
    const refused = originValidationResponse(req, ['claude.ai', 'claude.com'])
    if (refused) return refused

    const site = siteUrl(req)
    const resource = `${site}/functions/v1/mcp`
    const path = new URL(req.url).pathname.replace(/^\/mcp/, '')
    if (path === METADATA && req.method === 'GET') {
      return Response.json({
        resource, authorization_servers: [`${site}/auth/v1`],
        scopes_supported: ['email'], bearer_methods_supported: ['header'],
      })
    }
    if (path !== '' && path !== '/') return new Response('Not found', { status: 404 })

    const signIn = (error = '') => new Response(null, {
      status: 401,
      headers: { 'www-authenticate': `Bearer ${error}resource_metadata="${resource}${METADATA}", scope="email"` },
    })
    const token = /^Bearer ([\w.-]+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]
    if (!token) return signIn()
    try {
      if (await rpcFor(token)('mcp_check') !== true) return signIn('error="invalid_token", ')
    } catch (e) {
      if (e instanceof BadToken || e instanceof ToolError) return signIn('error="invalid_token", ')
      console.error('Token check failed:', (e as Error).message)
      return new Response('Try again later', { status: 503 })
    }
    return handler.fetch(req, { authInfo: { token, clientId: 'claude', scopes: [] } })
  }
}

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

import { createMcpHandler, originValidationResponse } from '@modelcontextprotocol/server'
import { BadToken, type Rpc, ToolError } from '../_shared/rpc.ts'
import type { Desk } from './desk.ts'
import { buildServer } from './tools.ts'

const METADATA = '/oauth-protected-resource'

/**
 * The address Claude connects to. It holds no key of its own: each request must carry the owner's token
 * for Claude, which is passed on to the database, and the database decides.
 */
export function mcpEndpoint(
  rpcFor: (token: string) => Rpc, siteUrl: (req: Request) => string, deskFor: (token: string, rpc: Rpc, site: string) => Desk,
) {
  const handler = createMcpHandler(ctx => {
    const { token, extra } = ctx.authInfo!
    const rpc = rpcFor(token)
    return buildServer(rpc, deskFor(token, rpc, extra!.site as string))
  }, { maxRequestBodySize: 1024 * 1024, onerror: e => console.error('MCP:', e.message) })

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
    return handler.fetch(req, { authInfo: { token, clientId: 'claude', scopes: [], extra: { site } } })
  }
}

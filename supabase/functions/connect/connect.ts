import { clean, type Fetch, send } from '../_shared/http.ts'
import { GRAPH, GRAPH_VERSION, graph, graphError } from '../_shared/meta.ts'
import { PlatformError, type PlatformName } from '../_shared/platform.ts'
import { BadToken, type Rpc, ToolError } from '../_shared/rpc.ts'
import { googleToken, youtubeError } from '../_shared/youtube.ts'

/** What this app may do on the owner's Pages and Instagram accounts. docs/META_SETUP.md explains each one. */
export const META_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_read_user_content',
  'pages_manage_engagement', 'instagram_basic', 'instagram_content_publish', 'instagram_manage_comments', 'business_management']
const LINKEDIN_SCOPES = ['openid', 'profile', 'w_member_social']
/** The narrower youtube.upload could not make an approved video public. */
const YOUTUBE_SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl'

type Provider = 'meta' | 'linkedin' | 'youtube'
const KEYS = {
  meta: ['META_APP_ID', 'META_APP_SECRET'], linkedin: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
  youtube: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
} as const
const SIGN_IN = {
  meta: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`, linkedin: 'https://www.linkedin.com/oauth/v2/authorization',
  youtube: 'https://accounts.google.com/o/oauth2/v2/auth',
}

export interface Secrets {
  META_APP_ID?: string; META_APP_SECRET?: string; META_CONFIG_ID?: string
  LINKEDIN_CLIENT_ID?: string; LINKEDIN_CLIENT_SECRET?: string
  GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string
}
interface Found { platform: PlatformName; platform_id: string; name: string; token: string; expires_at: string | null }
interface Deps {
  /** The database as the person who is asking. It decides who may connect accounts. */
  asUser: (token: string) => Rpc
  /** The database as the server, used only to put away what a platform returned. */
  asServer: Rpc
  secrets: Secrets
  fetcher?: Fetch
}

/** Connects accounts: {action: 'start'} gives the address to sign in at, {action: 'finish'} uses what comes back. */
export function connectEndpoint({ asUser, asServer, secrets, fetcher = fetch }: Deps) {
  return async (req: Request): Promise<Response> => {
    // Any page may ask, because asking needs the owner's own sign-in token, which no other page has.
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': req.headers.get('access-control-request-headers') ?? 'authorization, apikey, content-type',
      'cache-control': 'no-store',
    }
    const answer = (status: number, body: unknown) => Response.json(body, { status, headers })
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    const token = /^Bearer ([\w.-]+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]
    if (req.method !== 'POST' || !token) return answer(401, { error: 'Not allowed' })

    try {
      const a = await req.json().catch(() => ({})) as Record<string, unknown>
      const text = (k: string) => typeof a[k] === 'string' ? (a[k] as string).slice(0, 4000) : ''
      if (a.action === 'start') return answer(200, { url: await start(asUser(token), text('provider'), text('redirect')) })
      if (a.action === 'finish') return answer(200, await finish(asUser(token), text('state'), text('code')))
      return answer(400, { error: 'Unknown action' })
    } catch (e) {
      if (e instanceof BadToken) return answer(401, { error: 'Your sign-in has expired. Sign in again.' })
      if (e instanceof ToolError || e instanceof PlatformError) return answer(400, { error: e.message })
      console.error('Connecting failed:', (e as Error).message)
      return answer(500, { error: 'Something went wrong. Try again.' })
    }
  }

  function keys(provider: Provider) {
    const missing = KEYS[provider].filter(n => !secrets[n])
    if (missing.length) {
      throw new ToolError(`Not set up yet: add ${missing.join(' and ')} in Supabase under Edge Functions > Secrets. ` +
        `See docs/${provider.toUpperCase()}_SETUP.md.`)
    }
    return KEYS[provider].map(n => secrets[n]!)
  }

  async function start(user: Rpc, provider: string, redirect: string) {
    if (provider !== 'meta' && provider !== 'linkedin' && provider !== 'youtube') throw new ToolError('Unknown platform')
    const [client_id] = keys(provider)
    const state = await user('start_connect', { p_provider: provider, p_redirect: redirect }) as string
    const url = new URL(SIGN_IN[provider])
    const scope: Record<string, string> = provider === 'linkedin' ? { scope: LINKEDIN_SCOPES.join(' ') }
      // Google gives a token that lasts only when asked this way, and each channel is chosen in a sign-in of its own.
      : provider === 'youtube' ? { scope: YOUTUBE_SCOPE, access_type: 'offline', prompt: 'consent select_account' }
      : secrets.META_CONFIG_ID ? { config_id: secrets.META_CONFIG_ID } : { scope: META_SCOPES.join(',') }
    url.search = new URLSearchParams({ response_type: 'code', client_id, redirect_uri: redirect, state, ...scope }).toString()
    return url.href
  }

  async function finish(user: Rpc, state: string, code: string) {
    // Fails unless this same person started it, moments ago, and has not used it yet.
    const s = await user('finish_connect', { p_state: state }) as { provider: Provider; redirect: string; user: string }
    const { found, missing } = await { meta: metaAccounts, linkedin: linkedinAccount, youtube: youtubeChannel }[s.provider](code, s.redirect)
    await asServer('store_found_accounts', { p_user: s.user, p_found: found })
    return { found: found.length, missing }
  }

  async function metaAccounts(code: string, redirect_uri: string): Promise<{ found: Found[]; missing: string[] }> {
    const [client_id, client_secret] = keys('meta')
    const exchange = async (params: Record<string, string>) => {
      const query = new URLSearchParams({ client_id, client_secret, ...params })
      const res = await send(fetcher, 'Meta', `${GRAPH}/oauth/access_token?${query}`, {}, 20_000)
      const body = await res.json().catch(() => null)
      if (!body?.access_token) throw graphError(res.status, body?.error, [client_secret, ...Object.values(params)])
      return body.access_token as string
    }
    // Pages get tokens that do not run out only when the person's own token is a long-lived one.
    const short = await exchange({ code, redirect_uri })
    const g = graph(await exchange({ grant_type: 'fb_exchange_token', fb_exchange_token: short }), client_secret, fetcher)

    const permissions: { permission: string; status: string }[] = (await g('GET', 'me/permissions', { limit: '100' })).data
    const given = new Set(permissions.filter(p => p.status === 'granted').map(p => p.permission))
    const found: Found[] = []
    for (let after: string | undefined, i = 0; i < 10; i++) {
      const page = await g('GET', 'me/accounts', {
        fields: 'id,name,access_token,tasks,instagram_business_account{id,username}', limit: '100', after,
      })
      for (const p of page.data) {
        // Without this task the person may look at the Page but not post to it.
        if (!p.access_token || (p.tasks && !p.tasks.includes('CREATE_CONTENT') && !p.tasks.includes('MANAGE'))) continue
        found.push({ platform: 'facebook', platform_id: p.id, name: p.name, token: p.access_token, expires_at: null })
        const ig = p.instagram_business_account
        if (ig) found.push({ platform: 'instagram', platform_id: ig.id, name: `@${ig.username ?? p.name}`, token: p.access_token, expires_at: null })
      }
      after = page.paging?.next && page.paging.cursors?.after
      if (!after) break
    }
    // The person's own token ends here: only the tokens of single Pages are kept.
    return { found, missing: META_SCOPES.filter(s => !given.has(s)) }
  }

  async function linkedinAccount(code: string, redirect_uri: string): Promise<{ found: Found[]; missing: string[] }> {
    const [client_id, client_secret] = keys('linkedin')
    const res = await send(fetcher, 'LinkedIn', 'https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id, client_secret, redirect_uri }),
    }, 20_000)
    const t = await res.json().catch(() => null)
    if (!res.ok || !t?.access_token) {
      throw new ToolError(`LinkedIn refused the sign-in. ${clean(t?.error_description, [code, client_secret])}`.trim())
    }
    const who = await send(fetcher, 'LinkedIn', 'https://api.linkedin.com/v2/userinfo', {
      headers: { authorization: `Bearer ${t.access_token}` },
    }, 20_000)
    const me = await who.json().catch(() => null)
    if (!who.ok || !me?.sub) throw new ToolError('LinkedIn did not say whose profile this is. Check that the app has both products from docs/LINKEDIN_SETUP.md.')
    const given = String(t.scope ?? LINKEDIN_SCOPES.join(' ')).split(/[\s,]+/)
    return {
      found: [{
        platform: 'linkedin', platform_id: me.sub, name: me.name ?? 'LinkedIn profile', token: t.access_token,
        expires_at: new Date(Date.now() + Number(t.expires_in ?? 5_184_000) * 1000).toISOString(),
      }],
      missing: given.includes('w_member_social') ? [] : ['w_member_social'],
    }
  }

  async function youtubeChannel(code: string, redirect_uri: string): Promise<{ found: Found[]; missing: string[] }> {
    const [id, secret] = keys('youtube')
    const { body: t } = await googleToken(fetcher, { id, secret }, { grant_type: 'authorization_code', code, redirect_uri })
    if (!t?.access_token) {
      throw new ToolError(`Google refused the sign-in. ${clean(t?.error_description ?? t?.error, [code, secret])}`.trim())
    }
    if (!String(t.scope ?? '').split(' ').includes(YOUTUBE_SCOPE)) {
      throw new ToolError('Google did not allow access to your YouTube videos. Press Connect YouTube again and tick the box about YouTube.')
    }
    if (!t.refresh_token) throw new ToolError('Google gave access for one hour only. Press Connect YouTube again.')
    const res = await send(fetcher, 'YouTube', 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
      headers: { authorization: `Bearer ${t.access_token}` },
    }, 20_000)
    const answer = await res.json().catch(() => null)
    if (!res.ok) throw youtubeError(res.status, answer?.error, [t.access_token, t.refresh_token])
    // deno-lint-ignore no-explicit-any
    const found: Found[] = (answer?.items ?? []).map((c: any) => ({
      platform: 'youtube', platform_id: c.id, name: c.snippet?.title || 'YouTube channel', token: t.refresh_token,
      // Only an app that is still in "Testing" gets an end date: 7 days.
      expires_at: t.refresh_token_expires_in ? new Date(Date.now() + Number(t.refresh_token_expires_in) * 1000).toISOString() : null,
    }))
    if (!found.length) throw new ToolError('There is no YouTube channel here. Make one on YouTube, or choose another account, and connect again.')
    return { found, missing: [] }
  }
}

// Stands in for the servers of Meta, LinkedIn and Google. It answers as their documentation describes (docs/LIMITS.md),
// refuses what they would refuse, and remembers everything it was asked.
import { createHmac } from 'node:crypto'

export const APP = { id: 'app-1', secret: 'APP-SECRET-abcdefghijklmnopqrstuvwxyz' }
export const LINKEDIN_APP = { id: 'li-1', secret: 'LI-SECRET-abcdefghijklmnopqrstuvwxyz' }
export const GOOGLE_APP = { id: 'g-1', secret: 'GOCSPX-SECRET-abcdefghijklmnopqrstuvwxyz' }
export const TOKENS = {
  page: 'EAAB-PAGE-TOKEN-0123456789', userShort: 'EAAB-USER-SHORT-0123456789', userLong: 'EAAB-USER-LONG-0123456789',
  linkedin: 'AQX-LINKEDIN-TOKEN-0123456789',
  google: '1//GOOGLE-REFRESH-TOKEN-0123456789', googleHour: 'ya29.GOOGLE-HOUR-TOKEN-0123456789',
}
export const PAGE = '1001', IG = '17840001'

export interface Call { method: string; url: URL; path: string; headers: Headers; params: Record<string, string>; json: any; bytes: number }
type Answer = Response | Error | undefined

export const metaError = (code: number, extra: Record<string, unknown> = {}, status = 400) =>
  Response.json({ error: { message: `Error ${code}`, code, type: 'OAuthException', ...extra } }, { status })

export const googleError = (code: number, reason: string, message = `Error ${reason}`) =>
  Response.json({ error: { code, message, errors: [{ reason, domain: 'youtube', message }] } }, { status: code })

export function fakePlatforms() {
  const calls: Call[] = []
  const state = {
    posts: [] as { id: string; message?: string; created_time: string }[],
    igMedia: [] as { id: string; caption?: string; timestamp: string }[],
    photos: new Map<string, Record<string, string>>(),
    containers: new Map<string, { status: string; params: Record<string, string> }>(),
    comments: [] as any[], igComments: [] as any[], replies: [] as any[],
    linkedin: [] as any[], uploads: [] as number[],
    videos: new Map<string, { snippet: any; status: any; bytes: number }>(),
    /** Changes what Google answers to a sign-in, and which channels it has. */
    google: {} as Record<string, unknown>, channels: [{ id: 'UC1', snippet: { title: 'আমার চ্যানেল' } }] as any[],
    granted: null as string[] | null,
    pages: [{ id: PAGE, name: 'আমার পেজ', access_token: TOKENS.page, tasks: ['CREATE_CONTENT', 'MODERATE'], instagram_business_account: { id: IG, username: 'my.shop' } }] as any[],
    /** Runs before each answer. Return something to answer differently. */
    before: (_: Call): Answer => undefined,
    /** Runs after the work is done, so the answer can be lost. */
    after: (_: Call): Answer => undefined,
  }
  let n = 0
  const id = (prefix: string) => `${prefix}${++n}`
  const now = () => new Date().toISOString()

  const fetcher = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input)
    const body = init.body
    const c: Call = {
      method: init.method ?? 'GET', url, path: url.pathname, headers: new Headers(init.headers),
      params: Object.fromEntries([...url.searchParams, ...(body instanceof URLSearchParams ? body : [])]),
      json: typeof body === 'string' ? JSON.parse(body) : null, bytes: body instanceof Uint8Array ? body.length : 0,
    }
    calls.push(c)
    const give = (a: Answer) => { if (a instanceof Error) throw a; return a }
    const early = give(state.before(c))
    if (early) return early
    const answer = await route(c)
    return give(state.after(c)) ?? answer
  }) as typeof fetch

  async function route(c: Call): Promise<Response> {
    if (c.url.hostname === 'files.example.test') return new Response(new Uint8Array(c.path.endsWith('.mp4') ? 9 * 1024 * 1024 : 1000))
    if (c.url.hostname === 'graph.facebook.com') return meta(c)
    if (c.url.hostname.endsWith('linkedin.com')) return linkedin(c)
    if (c.url.hostname.endsWith('googleapis.com')) return google(c)
    throw new Error(`Unexpected address: ${c.url.hostname}`)
  }

  function meta(c: Call): Response {
    const path = c.path.replace('/v27.0/', '')
    if (path === 'oauth/access_token') {
      if (c.params.client_secret !== APP.secret || c.params.client_id !== APP.id) return metaError(1)
      if (c.params.code === 'good-code') return Response.json({ access_token: TOKENS.userShort, expires_in: 5000 })
      if (c.params.fb_exchange_token === TOKENS.userShort) return Response.json({ access_token: TOKENS.userLong, expires_in: 5_184_000 })
      return metaError(100, { message: `This authorization code is not valid: ${c.params.code}` })
    }
    const token = c.headers.get('authorization')?.replace('Bearer ', '') ?? ''
    if (!([TOKENS.page, TOKENS.userLong] as string[]).includes(token)) return metaError(190, { message: `Malformed access token ${token}` }, 401)
    if (c.params.appsecret_proof !== createHmac('sha256', APP.secret).update(token).digest('hex')) return metaError(100, { message: 'Invalid appsecret_proof' })
    if (token === TOKENS.userLong) {
      if (path === 'me/permissions') {
        const all = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_read_user_content', 'pages_manage_engagement',
          'instagram_basic', 'instagram_content_publish', 'instagram_manage_comments', 'business_management']
        return Response.json({ data: all.map(permission => ({ permission, status: !state.granted || state.granted.includes(permission) ? 'granted' : 'declined' })) })
      }
      if (path === 'me/accounts') {
        const at = Number(c.params.after ?? 0)
        const more = at + 1 < state.pages.length
        return Response.json({ data: state.pages.slice(at, at + 1), paging: { cursors: { after: String(at + 1) }, ...(more && { next: 'x' }) } })
      }
    }
    const [who, edge] = path.split('/')
    if (c.method === 'POST') {
      if (path === `${PAGE}/photos`) {
        if (c.params.published !== 'false') return metaError(100)
        const photo = id('photo-')
        state.photos.set(photo, c.params)
        return Response.json({ id: photo })
      }
      if (path === `${PAGE}/feed`) {
        const post = { id: `${PAGE}_${id('')}`, message: c.params.message, created_time: now() }
        state.posts.unshift(post)
        return Response.json({ id: post.id })
      }
      if (path === `${PAGE}/videos`) {
        const video = id('90')
        state.posts.unshift({ id: `${PAGE}_${video}7`, message: c.params.description, created_time: now() })
        return Response.json({ id: video })
      }
      if (path === `${IG}/media`) {
        const made = id('container-')
        state.containers.set(made, { status: 'IN_PROGRESS', params: c.params })
        return Response.json({ id: made })
      }
      if (path === `${IG}/media_publish`) {
        const box = state.containers.get(c.params.creation_id)
        if (!box) return metaError(24, { error_subcode: 2207008 })
        if (box.status !== 'FINISHED') return metaError(9007, { error_subcode: 2207027 })
        box.status = 'PUBLISHED'
        const media = { id: id('media-'), caption: box.params.caption, timestamp: now() }
        state.igMedia.unshift(media)
        return Response.json({ id: media.id })
      }
      if (edge === 'comments' || edge === 'replies') {
        const own = edge === 'comments' ? { from: { id: PAGE, name: 'আমার পেজ' }, created_time: now(), message: c.params.message }
          : { username: 'my.shop', timestamp: now(), text: c.params.message }
        const reply = { id: id('reply-'), under: who, ...own }
        state.replies.push(reply)
        return Response.json({ id: reply.id })
      }
    }
    if (path === `${PAGE}/published_posts`) {
      return c.params.fields.includes('comments') ? Response.json({ data: state.posts.map(p => ({ id: p.id, comments: { data: state.comments } })) })
        : Response.json({ data: state.posts })
    }
    if (path === `${IG}/media`) return Response.json({ data: state.igMedia })
    if (path === IG) {
      return Response.json({ username: 'my.shop', ...(c.params.fields.includes('media') && { media: { data: state.igMedia.map(m => ({ id: m.id, comments: { data: state.igComments } })) } }) })
    }
    if (edge === 'comments' || edge === 'replies') return Response.json({ data: state.replies.filter(r => r.under === who) })
    if (path.startsWith('90')) return Response.json({ post_id: `${path}7` })
    const box = state.containers.get(path)
    if (box) return Response.json({ status_code: box.status, status: `${box.status}: details` })
    return metaError(100, { message: `Unknown path ${path}` })
  }

  function linkedin(c: Call): Response {
    if (c.path === '/oauth/v2/accessToken') {
      if (c.params.code !== 'good-code' || c.params.client_secret !== LINKEDIN_APP.secret) {
        return Response.json({ error: 'invalid_request', error_description: `Bad code ${c.params.code}` }, { status: 400 })
      }
      return Response.json({ access_token: TOKENS.linkedin, expires_in: 5_184_000, scope: 'openid,profile,w_member_social' })
    }
    if (c.headers.get('authorization') !== `Bearer ${TOKENS.linkedin}`) return Response.json({ message: 'Invalid access token' }, { status: 401 })
    if (c.path === '/v2/userinfo') return Response.json({ sub: 'member-1', name: 'মালিক Owner' })
    if (c.path === '/dms-uploads/file') { state.uploads.push(c.bytes); return new Response(null, { status: 201, headers: { etag: `etag-${state.uploads.length}` } }) }
    if (c.headers.get('linkedin-version') !== '202611' || c.headers.get('x-restli-protocol-version') !== '2.0.0') return Response.json({ message: 'No version' }, { status: 426 })
    const action = c.params.action
    const uploadUrl = 'https://www.linkedin.com/dms-uploads/file'
    if (c.path === '/rest/images' && action === 'initializeUpload') return Response.json({ value: { uploadUrl, image: `urn:li:image:${id('I')}` } })
    if (c.path === '/rest/videos' && action === 'initializeUpload') {
      const size = c.json.initializeUploadRequest.fileSizeBytes as number, part = 4 * 1024 * 1024
      return Response.json({ value: {
        video: `urn:li:video:${id('V')}`, uploadToken: 'up',
        uploadInstructions: Array.from({ length: Math.ceil(size / part) }, (_, i) => ({ uploadUrl, firstByte: i * part, lastByte: Math.min(size, (i + 1) * part) - 1 })),
      } })
    }
    if (c.path === '/rest/videos' && action === 'finalizeUpload') return new Response(null, { status: 200 })
    if (/^\/rest\/(images|videos)\/urn/.test(c.path)) return Response.json({ status: 'AVAILABLE' })
    if (c.path === '/rest/posts' && c.method === 'POST') {
      state.linkedin.push(c.json)
      return new Response(null, { status: 201, headers: { 'x-restli-id': `urn:li:share:${id('')}` } })
    }
    return Response.json({ message: `Unknown path ${c.path}` }, { status: 404 })
  }

  let sending: any
  function google(c: Call): Response {
    if (c.url.hostname === 'oauth2.googleapis.com') {
      if (c.params.client_secret !== GOOGLE_APP.secret) return Response.json({ error: 'invalid_client', error_description: 'Unauthorized' }, { status: 401 })
      const first = c.params.grant_type === 'authorization_code'
      if (first ? c.params.code !== 'good-code' : c.params.refresh_token !== TOKENS.google) {
        return Response.json({ error: 'invalid_grant', error_description: `Bad Request ${c.params.code ?? c.params.refresh_token}` }, { status: 400 })
      }
      return Response.json({ access_token: TOKENS.googleHour, expires_in: 3599, scope: 'https://www.googleapis.com/auth/youtube.force-ssl', token_type: 'Bearer',
        ...(first && { refresh_token: TOKENS.google, ...state.google }) })
    }
    if (c.headers.get('authorization') !== `Bearer ${TOKENS.googleHour}`) return googleError(401, 'authError')
    if (c.path === '/youtube/v3/channels') return Response.json({ items: state.channels })
    if (c.path === '/upload/youtube/v3/videos') {
      if (c.method === 'POST') {
        sending = { ...c.json, size: Number(c.headers.get('x-upload-content-length')) }
        return new Response(null, { status: 200, headers: { location: 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=u1' } })
      }
      if (c.params.upload_id !== 'u1' || c.bytes !== sending.size) return googleError(400, 'badContent')
      const made = id('video-')
      state.videos.set(made, { snippet: sending.snippet, status: { ...sending.status, uploadStatus: 'uploaded' }, bytes: c.bytes })
      return Response.json({ id: made })
    }
    const video = state.videos.get(c.params.id ?? c.json?.id)
    if (c.path === '/youtube/v3/videos' && c.method === 'GET') return Response.json({ items: video ? [{ status: video.status }] : [] })
    if (c.path === '/youtube/v3/videos' && c.method === 'PUT' && video) {
      video.status = { embeddable: false, publicStatsViewable: false, ...c.json.status, uploadStatus: video.status.uploadStatus }
      return Response.json({ id: c.json.id, status: video.status })
    }
    return googleError(404, 'videoNotFound')
  }

  return { fetcher, calls, state }
}

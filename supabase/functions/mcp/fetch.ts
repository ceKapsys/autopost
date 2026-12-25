import { FILE_LIMITS, MB, MEDIA_LIMITS } from '../_shared/limits.ts'
import { BadFile, ToolError } from '../_shared/rpc.ts'

// deno-lint-ignore no-explicit-any
declare const Deno: any

/** All addresses that a name stands for. An empty list means that the name does not exist. */
export type Resolve = (host: string) => Promise<string[]>

// Their terms forbid collecting files outside their own interfaces.
const SOCIAL = /(^|\.)(facebook\.com|fb\.com|fb\.watch|fbcdn\.net|fbsbx\.com|instagram\.com|cdninstagram\.com|threads\.(net|com)|linkedin\.com|licdn\.com|tiktok\.com|tiktokcdn\.com|youtube\.com|youtu\.be|x\.com|twitter\.com|twimg\.com)$/
const INSIDE = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private|test|example|invalid|onion|arpa)$/

/** Refuses every address that is not an ordinary public website, so this cannot be used to look inside a network. */
export function checkAddress(address: string): URL {
  let url: URL
  try { url = new URL(address) } catch { throw new BadFile('That is not a web address.') }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (url.protocol !== 'https:') throw new BadFile('The address must start with https://.')
  if (url.port || url.username || url.password) throw new BadFile('The address must not hold a port, a user name or a password.')
  // The URL parser turns every way of writing an IPv4 address into digits, and puts IPv6 in brackets.
  if (host.startsWith('[') || /(^|\.)\d+$/.test(host) || !host.includes('.') || INSIDE.test(host)) {
    throw new BadFile('The address must be a public website.')
  }
  if (SOCIAL.test(host)) throw new BadFile('Files cannot be taken from a social network. Use the original file.')
  return url
}

/** True for an address on the open internet. Everything private, reserved or shared is false, and so is anything unclear. */
export function isPublic(ip: string): boolean {
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip)?.slice(1).map(Number)
  if (v4) {
    const [a, b, c] = v4
    return !(v4.some(n => n > 255) || a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32)
      || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99)))
      || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113))
  }
  const [first, second = '0'] = ip.toLowerCase().split(':')
  const a = parseInt(first, 16), b = parseInt(second || '0', 16)
  // Public IPv6 starts with 2 or 3. Of those, 2001:0 and 2002 carry an IPv4 address inside, and 2001:db8 is for examples.
  return a >= 0x2000 && a <= 0x3fff && a !== 0x2002 && !(a === 0x2001 && (b < 0x200 || b === 0xdb8))
}

/** Asks the system, or a public name service where the system does not allow that. */
export async function resolveName(host: string, get: typeof fetch = fetch): Promise<string[]> {
  const types = [['A', 1], ['AAAA', 28]] as const
  const none = (e: unknown) => {
    if ((e as Error).name === 'NotFound') return [] as string[]
    throw e
  }
  try {
    return (await Promise.all(types.map(([t]) => (Deno.resolveDns(host, t) as Promise<string[]>).catch(none)))).flat()
  } catch { /* not possible here */ }
  return (await Promise.all(types.map(async ([t, code]) => {
    const res = await get(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${t}`, {
      headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(10_000), redirect: 'error',
    })
    if (!res.ok) throw new Error(`the name service answered ${res.status}`)
    const { Answer = [] } = await res.json() as { Answer?: { type: number; data: string }[] }
    return Answer.filter(a => a.type === code).map(a => a.data)
  }))).flat()
}

/**
 * Downloads one file from a public address. The name and the addresses behind it are checked first, and again after
 * each redirect. No cookie or sign-in is ever sent.
 *
 * One gap stays: the download looks the name up once more, and a name can change in between. Edge Functions cannot
 * fix a download to one address. Nothing private is reachable from them, and what comes back must be a photo or video.
 */
export async function download(address: string, get: typeof fetch = fetch, resolve: Resolve = resolveName): Promise<Uint8Array> {
  const signal = AbortSignal.timeout(FILE_LIMITS.download_seconds * 1000)
  let url = checkAddress(address)
  try {
    for (let i = 0; i <= FILE_LIMITS.redirects; i++) {
      const behind = await resolve(url.hostname)
      if (!behind.length) throw new BadFile('That website does not exist.')
      if (!behind.every(isPublic)) throw new BadFile('The address must be a public website.')
      const res = await get(url, {
        redirect: 'manual', credentials: 'omit', signal, headers: { accept: 'image/*,video/*', 'user-agent': 'media-fetcher/1.0' },
      })
      const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (next) {
        await res.body?.cancel()
        url = checkAddress(new URL(next, url).href)
        continue
      }
      if (!res.ok) {
        await res.body?.cancel()
        throw new ToolError(`That website answered ${res.status}. Check that the file opens without signing in, then try again.`)
      }
      if (/^text\/html/i.test(res.headers.get('content-type') ?? '')) {
        await res.body?.cancel()
        throw new BadFile('That address opens a web page, not a file. Use the address of the picture or video itself.')
      }
      return await readAll(res)
    }
  } catch (e) {
    if (e instanceof ToolError) throw e
    throw new ToolError('That address could not be reached in time. Try again, or use request_media_upload.')
  }
  throw new BadFile('That address redirects too many times.')
}

/** Reads a body, and stops as soon as it is larger than allowed. */
export async function readAll(res: Response, most = MEDIA_LIMITS.video_mb * MB): Promise<Uint8Array> {
  const tooLarge = () => new BadFile(`The file is larger than ${most / MB} MB. Make it smaller and try again.`)
  if (Number(res.headers.get('content-length')) > most) {
    await res.body?.cancel()
    throw tooLarge()
  }
  const parts: Uint8Array[] = []
  let size = 0
  const reader = res.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > most) {
      await reader.cancel()
      throw tooLarge()
    }
    parts.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  while (parts.length) { // lets each part go as soon as it is copied
    const part = parts.shift()!
    all.set(part, at)
    at += part.length
  }
  return all
}

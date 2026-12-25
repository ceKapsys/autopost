import { ToolError } from '../_shared/rpc.ts'

export const MAX_BYTES = 50 * 1024 * 1024 // what free storage takes
const LIMIT_MS = 60_000
const REDIRECTS = 5

// Their terms forbid collecting files outside their own interfaces.
const SOCIAL = /(^|\.)(facebook\.com|fb\.com|fb\.watch|fbcdn\.net|fbsbx\.com|instagram\.com|cdninstagram\.com|threads\.(net|com)|linkedin\.com|licdn\.com|tiktok\.com|tiktokcdn\.com|youtube\.com|youtu\.be|x\.com|twitter\.com|twimg\.com)$/
const INSIDE = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private|test|example|invalid|onion|arpa)$/

/** Refuses every address that is not an ordinary public website, so this cannot be used to look inside a network. */
export function checkAddress(address: string): URL {
  let url: URL
  try { url = new URL(address) } catch { throw new ToolError('That is not a web address.') }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (url.protocol !== 'https:') throw new ToolError('The address must start with https://.')
  if (url.port || url.username || url.password) throw new ToolError('The address must not hold a port, a user name or a password.')
  // The URL parser turns every way of writing an IPv4 address into digits, and puts IPv6 in brackets.
  if (host.startsWith('[') || /(^|\.)\d+$/.test(host) || !host.includes('.') || INSIDE.test(host)) {
    throw new ToolError('The address must be a public website.')
  }
  if (SOCIAL.test(host)) throw new ToolError('Files cannot be taken from a social network. Use the original file.')
  return url
}

/** Downloads one file from a public address. Each redirect is checked like the first address. */
export async function download(address: string, get: typeof fetch = fetch): Promise<Uint8Array> {
  const signal = AbortSignal.timeout(LIMIT_MS)
  let url = checkAddress(address)
  try {
    for (let i = 0; i <= REDIRECTS; i++) {
      const res = await get(url, { redirect: 'manual', signal, headers: { accept: 'image/*,video/mp4', 'user-agent': 'media-fetcher/1.0' } })
      const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (next) {
        await res.body?.cancel()
        url = checkAddress(new URL(next, url).href)
        continue
      }
      if (!res.ok) {
        await res.body?.cancel()
        throw new ToolError(`That website answered ${res.status}. Check that the file opens without signing in.`)
      }
      if (/^text\/html/i.test(res.headers.get('content-type') ?? '')) {
        await res.body?.cancel()
        throw new ToolError('That address opens a web page, not a file. Use the address of the picture or video itself.')
      }
      return await readAll(res)
    }
  } catch (e) {
    if (e instanceof ToolError) throw e
    throw new ToolError('That address could not be reached in time. Try again, or use an upload link.')
  }
  throw new ToolError('That address redirects too many times.')
}

/** Reads a body, and stops as soon as it is larger than allowed. */
export async function readAll(res: Response, most = MAX_BYTES): Promise<Uint8Array> {
  const tooLarge = () => new ToolError(`The file is larger than ${most / 1024 / 1024} MB. Make it smaller and try again.`)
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

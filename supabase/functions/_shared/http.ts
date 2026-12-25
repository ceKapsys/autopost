import { PlatformError } from './platform.ts'

export type Fetch = typeof fetch

/** Fetches with a time limit. A request that never got an answer is `unknown`: it may have been carried out. */
export async function send(fetcher: Fetch, name: string, url: string | URL, init: RequestInit, timeoutMs: number): Promise<Response> {
  try {
    return await fetcher(url, { redirect: 'error', ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch {
    // The reason may name the address, so it is not passed on.
    throw new PlatformError('unknown', `${name} did not answer.`)
  }
}

/** Platform messages are shown to the owner and stored. They sometimes repeat the token they were sent. */
export function clean(message: unknown, secrets: (string | undefined)[]): string {
  let text = String(message ?? '')
  for (const s of secrets) if (s) text = text.replaceAll(s, '…')
  return text.replace(/[\w.~+/-]{60,}={0,2}/g, '…').replace(/\s+/g, ' ').trim().slice(0, 300)
}

/** Platforms change spaces and line ends in what we send, so texts are compared without them. */
export const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? '').replace(/\s+/g, ' ').trim() === (b ?? '').replace(/\s+/g, ' ').trim()

/** Two minutes of room, because the platform's clock is not ours. */
export const sentSince = (at: string | undefined, started: string | null) =>
  !!at && !!started && Date.parse(at) >= Date.parse(started) - 120_000

export const isVideo = (m: { mime_type: string }) => m.mime_type.startsWith('video/')

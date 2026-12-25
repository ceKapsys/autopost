// Photos and videos on their way in: which addresses may be used, and what is made of a file.
import { readFileSync } from 'node:fs'
import encodePng, { init } from '@jsquash/png/encode.js'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MB } from '../functions/_shared/limits'
import { loadCodecs } from '../functions/mcp/codecs'
import { checkAddress, download, isPublic, resolveName } from '../functions/mcp/fetch'
import { type Pixels, prepare, shrink } from '../functions/mcp/media'
import { mp4, paint, withOrientation } from './pictures'

const wasm = async (path: string) => readFileSync(new URL(`../../node_modules/@jsquash/${path}`, import.meta.url))
const codecs = loadCodecs(wasm)
beforeAll(async () => { await init(await WebAssembly.compile(await wasm('png/codec/pkg/squoosh_png_bg.wasm'))) })
const ready = (file: Uint8Array, crop = false) => prepare(file, crop, async () => codecs)
const at = (p: Pixels, x: number, y: number) => [...p.data.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)]
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 25)

describe('addresses', () => {
  it.each(['https://example.com/a.jpg', 'https://cdn.shop.com.bd/x/y.mp4?token=1'])('accepts %s', u => {
    expect(checkAddress(u).href).toBe(u)
  })
  it.each([
    'http://example.com/a.jpg', 'ftp://example.com/a', 'file:///etc/passwd', 'data:image/png;base64,AAAA', 'nonsense',
    'https://localhost/a', 'https://127.0.0.1/a', 'https://2130706433/a', 'https://0x7f.1/a', 'https://017700000001/a', 'https://127.1/a',
    'https://169.254.169.254/latest/meta-data', 'https://10.0.0.5/a', 'https://[::1]/a', 'https://[::ffff:127.0.0.1]/a', 'https://kong/a', 'https://db.internal/a',
    'https://printer.local/a', 'https://localhost./a', 'https://example.com:8443/a', 'https://user:pass@example.com/a',
  ])('refuses %s', u => { expect(() => checkAddress(u)).toThrow() })
  it.each(['https://www.facebook.com/photo?fbid=1', 'https://scontent.cdninstagram.com/a.jpg', 'https://media.licdn.com/a', 'https://scontent-del1-1.xx.fbcdn.net/a.jpg'])(
    'does not collect from a social network: %s', u => { expect(() => checkAddress(u)).toThrow(/social network/) })
  it('is not fooled by a similar name', () => { expect(checkAddress('https://notfacebook.com/a.jpg').host).toBe('notfacebook.com') })
})

describe('the network behind a name', () => {
  it.each(['8.8.8.8', '104.16.1.1', '172.32.0.1', '100.128.0.1', '192.0.66.1', '2606:4700::1111', '2a00:1450:4001:82a::200e'])('is public: %s', ip => {
    expect(isPublic(ip)).toBe(true)
  })
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.1', '192.0.2.1', '192.168.1.1', '192.88.99.1',
    '198.18.0.1', '198.19.9.9', '198.51.100.1', '203.0.113.1', '224.0.0.1', '255.255.255.255', '999.1.1.1', 'nonsense', '',
    '::', '::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '2001:db8::1', '2001::1', '2002:a00:1::',
  ])('is not public: %s', ip => { expect(isPublic(ip)).toBe(false) })

  it('is asked from a public name service when the function may not ask the system', async () => {
    const asked: string[] = []
    const get = (async (u: string) => {
      asked.push(u)
      const v6 = u.endsWith('AAAA')
      // A name can first point to another name (type 5).
      return Response.json({ Answer: [{ type: 5, data: 'x.example.net.' }, v6 ? { type: 28, data: '2606:4700::1' } : { type: 1, data: '104.16.1.1' }] })
    }) as unknown as typeof fetch
    expect(await resolveName('shop.com', get)).toEqual(['104.16.1.1', '2606:4700::1'])
    expect(asked).toEqual(['A', 'AAAA'].map(t => `https://cloudflare-dns.com/dns-query?name=shop.com&type=${t}`))
    expect(await resolveName('nobody.com', (async () => Response.json({ Status: 3 })) as never)).toEqual([])
  })
})

describe('downloading', () => {
  const site = (answers: Record<string, Response>) => (async (u: string | URL | Request) => answers[String(u)]) as typeof fetch
  const to = (location: string) => new Response(null, { status: 302, headers: { location } })
  const open = async () => ['93.184.215.14']
  const fetchFrom = (get: typeof fetch, resolve = open) => download('https://a.com/1', get, resolve)

  it('follows three redirects, but checks each one', async () => {
    const get = site({ 'https://a.com/1': to('/2'), 'https://a.com/2': to('https://b.com/3'), 'https://b.com/3': to('/4'), 'https://b.com/4': new Response('ok') })
    expect(new TextDecoder().decode(await fetchFrom(get))).toBe('ok')
    await expect(fetchFrom(site({ 'https://a.com/1': to('http://169.254.169.254/') }))).rejects.toThrow(/https/)
    await expect(fetchFrom(site({ 'https://a.com/1': to('https://10.0.0.1/') }))).rejects.toThrow(/public website/)
    let asked = 0
    await expect(fetchFrom((async () => { asked++; return to('https://a.com/1') }) as never)).rejects.toThrow(/too many times/)
    expect(asked).toBe(4)
  })
  it('never asks a site whose name leads inside a network, also not after a redirect', async () => {
    const names: Record<string, string[]> = { 'a.com': ['93.184.215.14'], 'inside.com': ['93.184.215.14', '10.0.0.7'], 'meta.com.bd': ['169.254.169.254'], 'six.com': ['fd00::1'], 'gone.com': [] }
    const resolve = async (h: string) => names[h]
    const get = vi.fn(async () => to('https://inside.com/x'))
    await expect(download('https://a.com/1', get as never, resolve)).rejects.toThrow(/public website/)
    expect(get).toHaveBeenCalledTimes(1)
    for (const h of ['inside.com', 'meta.com.bd', 'six.com']) await expect(download(`https://${h}/`, get as never, resolve), h).rejects.toThrow(/public website/)
    await expect(download('https://gone.com/', get as never, resolve)).rejects.toThrow(/does not exist/)
    expect(get).toHaveBeenCalledTimes(1)
  })
  it('sends no cookie and no sign-in, and does not follow redirects by itself', async () => {
    let sent: RequestInit = {}
    await fetchFrom((async (_u: URL, init: RequestInit) => { sent = init; return new Response('ok') }) as never)
    expect(sent).toMatchObject({ redirect: 'manual', credentials: 'omit' })
    expect(Object.keys(sent.headers!).sort()).toEqual(['accept', 'user-agent'])
  })
  it('gives up on a site that never answers', async () => {
    const clock = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('late', 'TimeoutError')))
    const slow = (async (_u: URL, { signal }: RequestInit) => { signal!.throwIfAborted() }) as never
    await expect(fetchFrom(slow)).rejects.toThrow(/could not be reached in time/)
    expect(clock).toHaveBeenCalledWith(60_000)
    clock.mockRestore()
  })
  it('explains a web page, a refusal and a site that is down', async () => {
    const page = new Response('<html>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
    await expect(fetchFrom(site({ 'https://a.com/1': page }))).rejects.toThrow(/web page, not a file/)
    await expect(fetchFrom(site({ 'https://a.com/1': new Response('', { status: 403 }) }))).rejects.toThrow(/answered 403/)
    await expect(fetchFrom((async () => { throw new TypeError('secret inner detail') }) as never)).rejects.toThrow(/could not be reached/)
  })
  it('stops at 50 MB, whatever the site says about the size', async () => {
    const big = new Response('x', { headers: { 'content-length': String(50 * MB + 1) } })
    await expect(fetchFrom(site({ 'https://a.com/1': big }))).rejects.toThrow(/larger than 50 MB/)
    let sent = 0
    const endless = new ReadableStream({ pull(c) { sent += 4e6; c.enqueue(new Uint8Array(4e6)) } })
    await expect(fetchFrom(site({ 'https://a.com/1': new Response(endless) }))).rejects.toThrow(/larger than 50 MB/)
    expect(sent).toBeLessThan(50 * MB + 2e7)
  })
})

describe('photos', () => {
  it('become a JPEG no wider than 1440, with their colours', async () => {
    const png = new Uint8Array(await encodePng(paint(2000, 1000) as ImageData))
    const out = await ready(png)
    expect(out).toMatchObject({ mime: 'image/jpeg', width: 1440, height: 720, durationMs: null })
    const back = await codecs.decode('jpeg', out.file)
    expect([back.width, back.height]).toEqual([1440, 720])
    expect(near(at(back, 300, 300), [220, 30, 30]) && near(at(back, 1200, 300), [30, 30, 220]), `${at(back, 300, 300)} ${at(back, 1200, 300)}`).toBe(true)
  })
  it('keep their size when they are small, and get a white background', async () => {
    const clear: Pixels = { data: new Uint8ClampedArray(40 * 50 * 4), width: 40, height: 50 }
    const out = await ready(new Uint8Array(await encodePng(clear as ImageData)))
    expect(out).toMatchObject({ width: 40, height: 50 })
    expect(near(at(await codecs.decode('jpeg', out.file), 20, 20), [255, 255, 255])).toBe(true)
  })
  it('are cropped to a shape Instagram accepts, only when asked', async () => {
    const tall = new Uint8Array(await encodePng(paint(900, 1600) as ImageData))
    expect(await ready(tall)).toMatchObject({ width: 900, height: 1600 })
    expect(await ready(tall, true)).toMatchObject({ width: 900, height: 1125 })
  })
  it('stand upright, and lose what the camera wrote in the file', async () => {
    const turned = withOrientation(await codecs.encode(paint(200, 100)), 6)
    expect(Buffer.from(turned).includes('SECRET-PLACE')).toBe(true)
    const out = await ready(turned)
    expect(out).toMatchObject({ width: 100, height: 200 })
    expect(Buffer.from(out.file).includes('SECRET-PLACE') || Buffer.from(out.file).includes('Exif')).toBe(false)
    // Turned a quarter clockwise, the red left half is on top.
    expect(near(at(await codecs.decode('jpeg', out.file), 50, 40), [220, 30, 30])).toBe(true)
  })
  it('are refused when too large to handle, before they are opened', async () => {
    const png = new Uint8Array(await encodePng(paint(20, 20) as ImageData))
    new DataView(png.buffer).setUint32(16, 60000); new DataView(png.buffer).setUint32(20, 60000)
    await expect(prepare(png, false, async () => { throw new Error('must not be opened') })).rejects.toThrow(/60000 × 60000/)
    await expect(prepare(new Uint8Array(16 * MB).fill(0xff).with(1, 0xd8) as Uint8Array, false, async () => codecs)).rejects.toThrow(/15 MB/)
  })
  it.each([
    ['a text file', new TextEncoder().encode('hello there, not a picture'), /Only JPEG/],
    ['an SVG', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), /Only JPEG/],
    ['an iPhone HEIC', mp4({ brand: 'heic' }), /HEIC/],
    ['a cut-off JPEG', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]), /cannot be read/],
  ])('do not include %s', async (_n, file, why) => { await expect(ready(file)).rejects.toThrow(why) })
  it('are averaged without shifting or dimming, whatever the size', () => {
    for (const [w, h] of [[1441, 777], [1999, 1501], [3024, 4032], [1440, 1440], [1500, 1], [5, 3000]]) {
      const grey: Pixels = { data: new Uint8ClampedArray(w * h * 4).fill(200), width: w, height: h }
      for (let i = 3; i < grey.data.length; i += 4) grey.data[i] = 255
      const { data } = shrink(grey, false)
      let least = 255, most = 0
      for (let i = 0; i < data.length; i += 4) { least = Math.min(least, data[i]); most = Math.max(most, data[i]) }
      expect([least, most], `${w}x${h}`).toEqual([200, 200])
    }
  })
})

describe('videos', () => {
  it('are measured, also when filmed upright, and MOV stays MOV', async () => {
    expect(await ready(mp4({ seconds: 12, width: 1920, height: 1080 }))).toMatchObject({ mime: 'video/mp4', width: 1920, height: 1080, durationMs: 12_000 })
    expect(await ready(mp4({ brand: 'qt  ', seconds: 12.5, width: 1920, height: 1080, upright: true })))
      .toMatchObject({ mime: 'video/quicktime', width: 1080, height: 1920, durationMs: 12_500 })
  })
  it('get their index moved to the front, still pointing at the same sound and pictures', async () => {
    const before = mp4(), { file } = await ready(before.slice())
    const names = (b: Uint8Array) => ['mdat', 'moov'].map(n => Buffer.from(b).indexOf(n))
    expect(names(before)[0]).toBeLessThan(names(before)[1])
    expect(names(file)[1]).toBeLessThan(names(file)[0])
    expect(file).toHaveLength(before.length)
    const places = (b: Uint8Array) => {
      const all = Buffer.from(b)
      return [...all.toString('latin1').matchAll(/stco/g)].map(m => all.toString('latin1', all.readUInt32BE(m.index + 12), all.readUInt32BE(m.index + 12) + 5))
    }
    expect([places(before), places(file)]).toEqual([['SOUND', 'PICTU'], ['SOUND', 'PICTU']])
    expect((await ready(file.slice())).file).toEqual(file) // nothing left to do
  })
  it('must be 3 seconds to 15 minutes, H.264 or HEVC, and readable', async () => {
    await expect(ready(mp4({ seconds: 2 }))).rejects.toThrow(/3 seconds to 15 minutes long. This one lasts 2 s/)
    await expect(ready(mp4({ fragmented: true }))).rejects.toThrow(/fragmented MP4/)
    await expect(ready(mp4({ seconds: 901 }))).rejects.toThrow(/3 seconds to 15 minutes/)
    await expect(ready(mp4({ codec: 'av01' }))).rejects.toThrow(/not H.264 or HEVC/)
    expect(await ready(mp4({ codec: 'hvc1' }))).toMatchObject({ mime: 'video/mp4' })
    for (const end of [30, 60, 200, 400]) await expect(ready(mp4().slice(0, end)), `${end} bytes`).rejects.toThrow(/cannot be read/)
  })
})

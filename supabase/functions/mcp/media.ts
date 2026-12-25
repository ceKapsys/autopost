import { cropForInstagram, MAX_WIDTH } from '../_shared/crop.ts'
import { ToolError } from '../_shared/rpc.ts'

/** A decoded picture: 4 bytes for each pixel. */
export interface Pixels { data: Uint8ClampedArray; width: number; height: number }
/** Reads and writes the picture formats. Loaded only when a photo arrives. */
export interface Codecs {
  decode(kind: Picture, file: Uint8Array): Promise<Pixels>
  encode(picture: Pixels): Promise<Uint8Array>
}
type Picture = 'jpeg' | 'png' | 'webp'
export interface Ready { file: Uint8Array; video: boolean; width: number | null; height: number | null }

// The free plan gives a function 256 MB of memory, and each pixel takes 4 bytes several times over.
const MOST_PIXELS = 16_800_000
const MOST_PHOTO_BYTES = 25 * 1024 * 1024

/** Turns any accepted file into what the platforms take: a JPEG of at most 1440 pixels wide, or an MP4 as it is. */
export async function prepare(file: Uint8Array, crop: boolean, codecs: () => Promise<Codecs>): Promise<Ready> {
  const kind = kindOf(file)
  if (kind === 'mp4') return { file, video: true, ...checkVideo(file) }

  if (file.length > MOST_PHOTO_BYTES) throw new ToolError('Photos can be 25 MB at most. Make it smaller and try again.')
  const size = pictureSize(kind, file)
  if (!size) throw new ToolError('This picture cannot be read. Save it as a JPEG and try again.')
  if (size.width * size.height > MOST_PIXELS) {
    throw new ToolError(`This picture is ${size.width} × ${size.height} pixels. 4096 × 4096 is the most. Make it smaller and try again.`)
  }
  const tools = await codecs()
  // Decoding also leaves out what a camera hides in the file, such as the place where a photo was taken.
  const picture = await tools.decode(kind, file).catch(() => {
    throw new ToolError('This picture cannot be read. Save it as a JPEG and try again.')
  })
  const small = shrink(picture, crop)
  return { file: await tools.encode(small), video: false, width: small.width, height: small.height }
}

const text = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to))

/** Looks at the file itself. Its name and the sender's word for it may be wrong. */
function kindOf(b: Uint8Array): Picture | 'mp4' {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (text(b, 0, 8) === '\x89PNG\r\n\x1a\n') return 'png'
  if (text(b, 0, 4) === 'RIFF' && text(b, 8, 12) === 'WEBP') return 'webp'
  if (text(b, 4, 8) === 'ftyp') {
    const brand = text(b, 8, 12)
    if (/^(hei|hev|mif1|msf1|avi)/.test(brand)) throw new ToolError('HEIC and AVIF photos are not accepted. Save it as a JPEG and try again.')
    if (brand === 'qt  ') throw new ToolError('This is a MOV video. Save it as MP4 and try again.')
    return 'mp4'
  }
  throw new ToolError('Only JPEG, PNG and WebP photos and MP4 videos are accepted.')
}

/** Reads the size from the start of the file, before spending memory on the whole picture. */
function pictureSize(kind: Picture, b: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  try {
    if (kind === 'png') return { width: v.getUint32(16), height: v.getUint32(20) }
    if (kind === 'webp') {
      const form = text(b, 12, 16)
      if (form === 'VP8 ') return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff }
      if (form === 'VP8L') {
        const n = v.getUint32(21, true)
        return { width: (n & 0x3fff) + 1, height: (n >>> 14 & 0x3fff) + 1 }
      }
      return { width: (v.getUint32(24, true) & 0xffffff) + 1, height: (v.getUint32(26, true) >>> 8) + 1 }
    }
    for (let i = 2; i < b.length;) {
      if (b[i] !== 0xff) return null
      const mark = b[i + 1]
      if (mark === 0xff) { i++; continue } // padding
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { width: v.getUint16(i + 7), height: v.getUint16(i + 5) }
      i += 2 + v.getUint16(i + 2)
    }
  } catch { /* the file ends too early */ }
  return null
}

/**
 * Crops, puts a white background behind anything see-through, and makes the picture smaller by averaging.
 * Works row by row, so it needs little memory next to the picture itself.
 */
export function shrink({ data, width: w, height: h }: Pixels, crop: boolean): Pixels {
  const area = crop ? cropForInstagram(w, h) : { x: 0, y: 0, width: w, height: h }
  const W = Math.min(area.width, MAX_WIDTH)
  const kx = W / area.width
  const H = Math.max(1, Math.round(area.height * kx))
  const ky = H / area.height

  // Which new column each old one falls into, and how much of it. The rest goes to the next column.
  const column = new Uint16Array(area.width), share = new Float32Array(area.width)
  for (let x = 0; x < area.width; x++) {
    column[x] = Math.min(W - 1, Math.floor(x * kx + 1e-9))
    share[x] = Math.min(kx, column[x] + 1 - x * kx)
  }
  const out = new Uint8ClampedArray(W * H * 4).fill(255)
  const row = new Float32Array(W * 3 + 3), sum = new Float32Array(W * 3)
  const put = (Y: number) => {
    for (let X = 0, i = 0, o = Y * W * 4; X < W; X++, o += 4) {
      out[o] = sum[i++]
      out[o + 1] = sum[i++]
      out[o + 2] = sum[i++]
    }
    sum.fill(0)
  }
  let Y = 0
  for (let y = 0; y < area.height; y++) {
    row.fill(0)
    let s = ((area.y + y) * w + area.x) * 4
    for (let x = 0; x < area.width; x++, s += 4) {
      const alpha = data[s + 3] / 255, white = 255 - data[s + 3]
      const r = data[s] * alpha + white, g = data[s + 1] * alpha + white, b = data[s + 2] * alpha + white
      const i = column[x] * 3, a = share[x], rest = kx - a
      row[i] += r * a; row[i + 1] += g * a; row[i + 2] += b * a
      row[i + 3] += r * rest; row[i + 4] += g * rest; row[i + 5] += b * rest
    }
    const here = Math.min(ky, Y + 1 - y * ky), rest = ky - here
    for (let i = 0; i < sum.length; i++) sum[i] += row[i] * here
    if ((y + 1) * ky >= Y + 1 - 1e-6 && Y < H - 1) {
      put(Y++)
      for (let i = 0; i < sum.length; i++) sum[i] = row[i] * rest
    }
  }
  put(Y)
  return { data: out, width: W, height: H }
}

/** Reads an MP4's own table of contents: the length, and the size of the picture. */
function checkVideo(b: Uint8Array): { width: number | null; height: number | null } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const broken = () => new ToolError('This video cannot be read. Save it as MP4 and try again.')
  /** The parts of a box, or of the whole file. */
  function* boxes(from: number, to: number) {
    for (let at = from; at + 8 <= to;) {
      let size = v.getUint32(at), head = 8
      if (size === 1 && at + 16 <= to) { size = Number(v.getBigUint64(at + 8)); head = 16 }
      if (size === 0) size = to - at
      if (size < head || at + size > to) return
      yield { name: text(b, at + 4, at + 8), from: at + head, to: at + size }
      at += size
    }
  }
  const moov = [...boxes(0, b.length)].find(x => x.name === 'moov')
  if (!moov) throw broken()
  let seconds = 0, width = 0, height = 0
  try {
    for (const part of boxes(moov.from, moov.to)) {
      if (part.name === 'mvhd') {
        const long = b[part.from] === 1
        seconds = (long ? Number(v.getBigUint64(part.from + 24)) : v.getUint32(part.from + 16)) / v.getUint32(part.from + (long ? 20 : 12))
      } else if (part.name === 'trak') {
        const tkhd = [...boxes(part.from, part.to)].find(x => x.name === 'tkhd')
        if (!tkhd) continue
        const w = v.getUint16(tkhd.to - 8), h = v.getUint16(tkhd.to - 4)
        if (w * h <= width * height) continue // sound has no size
        const turned = v.getInt32(tkhd.to - 44) === 0 // filmed with the phone upright
        width = turned ? h : w
        height = turned ? w : h
      }
    }
  } catch { throw broken() }
  if (!width || !Number.isFinite(seconds)) throw broken()
  if (seconds < 3 || seconds > 900) throw new ToolError('Videos must be 3 seconds to 15 minutes long.')
  return { width, height }
}

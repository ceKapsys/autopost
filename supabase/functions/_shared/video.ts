import { FILE_LIMITS } from './limits.ts'
import { BadFile } from './rpc.ts'

/** What an MP4 or MOV file says about itself. Read here because no ffprobe runs in an Edge Function or a browser. */
export interface Video { mime: 'video/mp4' | 'video/quicktime'; width: number; height: number; durationMs: number }

interface Box { name: string; start: number; from: number; to: number }
const text = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)

/** The parts of a box, or of the whole file. Stops at the first part that does not fit. */
function* boxes(b: Uint8Array, from = 0, to = b.length): Generator<Box> {
  const v = view(b)
  for (let at = from; at + 8 <= to;) {
    let size = v.getUint32(at), head = 8
    if (size === 1 && at + 16 <= to) { size = Number(v.getBigUint64(at + 8)); head = 16 }
    if (size === 0) size = to - at
    if (size < head || at + size > to) return
    yield { name: text(b, at + 4, at + 8), start: at, from: at + head, to: at + size }
    at += size
  }
}
/** Goes down through boxes by name, such as "mdia", "minf", "stbl". */
function inside(b: Uint8Array, box: Box | undefined, ...path: string[]): Box | undefined {
  for (const name of path) box = box && [...boxes(b, box.from, box.to)].find(x => x.name === name)
  return box
}

const broken = () => new BadFile('This video cannot be read. It may have been cut off on the way. Save it as MP4 and try again.')

/** Checks a video, and puts it in the order the platforms ask for. Changes the bytes it is given. */
export function readVideo(b: Uint8Array): Video {
  const top = [...boxes(b)]
  const moov = top.find(x => x.name === 'moov')
  if (top[0]?.name !== 'ftyp' || !moov) throw broken()
  const v = view(b)
  let seconds = 0, width = 0, height = 0, codec = ''
  try {
    for (const part of boxes(b, moov.from, moov.to)) {
      if (part.name === 'mvhd') {
        const long = b[part.from] === 1
        seconds = (long ? Number(v.getBigUint64(part.from + 24)) : v.getUint32(part.from + 16)) / v.getUint32(part.from + (long ? 20 : 12))
      } else if (part.name === 'trak') {
        const tkhd = inside(b, part, 'tkhd')
        if (!tkhd) continue
        const w = v.getUint16(tkhd.to - 8), h = v.getUint16(tkhd.to - 4)
        if (w * h <= width * height) continue // sound has no size
        const turned = v.getInt32(tkhd.to - 44) === 0 // filmed with the phone upright
        width = turned ? h : w
        height = turned ? w : h
        const stsd = inside(b, part, 'mdia', 'minf', 'stbl', 'stsd')
        codec = stsd ? text(b, stsd.from + 12, stsd.from + 16) : ''
      }
    }
  } catch { throw broken() }
  if (!width || !Number.isFinite(seconds) || !codec) throw broken()
  if (!FILE_LIMITS.video_codecs.includes(codec)) {
    throw new BadFile('This video is not H.264 or HEVC, which Instagram needs. Save it as an H.264 MP4 and try again.')
  }
  // Browsers and screen recorders write these. The index is spread over the file, so nothing in it can be checked.
  if (inside(b, moov, 'mvex')) throw new BadFile('This video is a fragmented MP4, as some browsers and recorders make. Save it as a normal MP4 and try again.')
  const [least, most] = FILE_LIMITS.video_seconds
  if (seconds < least || seconds > most) throw new BadFile(`Videos must be ${least} seconds to ${most / 60} minutes long. This one lasts ${Math.round(seconds * 10) / 10} s.`)
  indexFirst(b, top)
  return { mime: text(b, 8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4', width, height, durationMs: Math.round(seconds * 1000) }
}

/**
 * Instagram wants a video's index ("moov") before its pictures ("mdat"). Phones and many programs write it last.
 * This moves it to the front, in place, and corrects the addresses in it. The pictures and the sound stay as they are.
 */
function indexFirst(b: Uint8Array, top: Box[]) {
  const moov = top.find(x => x.name === 'moov')!, data = top.find(x => x.name === 'mdat'), to = top[0].to
  if (!data || data.start > moov.start) return
  const v = view(b), size = moov.to - moov.start
  const tables = [...boxes(b, moov.from, moov.to)].filter(x => x.name === 'trak').map(t => inside(b, t, 'mdia', 'minf', 'stbl')).filter(x => !!x)
    .flatMap(t => [...boxes(b, t.from, t.to)].filter(x => x.name === 'stco' || x.name === 'co64'))
  const each = (use: (at: number, wide: boolean) => void) => {
    for (const t of tables) {
      const wide = t.name === 'co64', step = wide ? 8 : 4, count = v.getUint32(t.from + 4)
      if (t.from + 8 + count * step > t.to) throw broken()
      for (let i = 0; i < count; i++) use(t.from + 8 + i * step, wide)
    }
  }
  each(() => {}) // looks at all of it before changing anything
  each((at, wide) => {
    const old = wide ? Number(v.getBigUint64(at)) : v.getUint32(at)
    if (old < to || old >= moov.start) return // not among what moves
    if (wide) v.setBigUint64(at, BigInt(old + size)); else v.setUint32(at, old + size)
  })
  const index = b.slice(moov.start, moov.to)
  b.copyWithin(to + size, to, moov.start)
  b.set(index, to)
}

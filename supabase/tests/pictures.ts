// Small made-up photos and videos for the tests.
import type { Pixels } from '../functions/mcp/media'

/** Red on the left, blue on the right. */
export function paint(width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set(i % width < width / 2 ? [220, 30, 30, 255] : [30, 30, 220, 255], i * 4)
  return { data, width, height }
}

/** Adds what a phone writes into a JPEG: which way up it was held, and more. */
export function withOrientation(jpeg: Uint8Array, orientation: number): Uint8Array {
  const tiff = Buffer.concat([Buffer.from('MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01', 'latin1'), Buffer.from([0, orientation, 0, 0, 0, 0, 0, 0]), Buffer.from('SECRET-PLACE')])
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(body.length + 2, 2)
  return new Uint8Array(Buffer.concat([jpeg.slice(0, 2), head, body, jpeg.slice(2)]))
}

/** The parts of an MP4 that say how long and how large it is. It has no real pictures in it. */
export function mp4({ brand = 'isom', seconds = 10, width = 1280, height = 720, upright = false } = {}): Uint8Array {
  const box = (name: string, ...parts: Uint8Array[]) => {
    const body = Buffer.concat(parts), head = Buffer.alloc(8)
    head.writeUInt32BE(body.length + 8); head.write(name, 4, 'latin1')
    return Buffer.concat([head, body])
  }
  const mvhd = Buffer.alloc(100)
  mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(seconds * 1000, 16)
  const tkhd = (w: number, h: number) => {
    const b = Buffer.alloc(84)
    const turn = upright && w ? [0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000] : [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]
    turn.forEach((n, i) => b.writeInt32BE(n, 40 + i * 4))
    b.writeUInt32BE(w * 65536, 76); b.writeUInt32BE(h * 65536, 80)
    return b
  }
  return new Uint8Array(Buffer.concat([
    box('ftyp', Buffer.from(`${brand}\0\0\0\0isom`, 'latin1')), box('mdat', Buffer.alloc(64)),
    box('moov', box('mvhd', mvhd), box('trak', box('tkhd', tkhd(0, 0))), box('trak', box('tkhd', tkhd(width, height)))),
  ]))
}

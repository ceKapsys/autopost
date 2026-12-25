// Google's Squoosh picture codecs, as WebAssembly. The function limits of the free plan rule out native ones.
import decodeJpeg, { init as startJpegDecoder } from '@jsquash/jpeg/decode.js'
import encodeJpeg, { init as startJpegEncoder } from '@jsquash/jpeg/encode.js'
import decodePng, { init as startPng } from '@jsquash/png/decode.js'
import decodeWebp, { init as startWebp } from '@jsquash/webp/decode.js'
import type { Codecs, Pixels } from './media.ts'

/** Gives a file of one of the packages, such as "jpeg/codec/dec/mozjpeg_dec.wasm". */
export type ReadWasm = (path: string) => Promise<Uint8Array>

// Some runtimes lack this browser class, which the codecs use to hand over pixels.
// deno-lint-ignore no-explicit-any
const scope = globalThis as any
scope.ImageData ??= class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} }

/** Each codec is started when it is first needed, and kept for the next photo. */
export function loadCodecs(read: ReadWasm): Codecs {
  const ready = new Map<string, Promise<unknown>>()
  const start = (path: string, init: (m: WebAssembly.Module) => Promise<unknown>) => {
    let p = ready.get(path)
    if (!p) {
      p = read(path).then(bytes => WebAssembly.compile(bytes as BufferSource)).then(init)
      p.catch(() => ready.delete(path))
      ready.set(path, p)
    }
    return p
  }
  const buffer = (b: Uint8Array) => (b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer) as ArrayBuffer
  return {
    async decode(kind, file) {
      if (kind === 'png') {
        await start('png/codec/pkg/squoosh_png_bg.wasm', startPng as never)
        return await decodePng(buffer(file)) as Pixels
      }
      if (kind === 'webp') {
        await start('webp/codec/dec/webp_dec.wasm', startWebp)
        return await decodeWebp(buffer(file)) as Pixels
      }
      await start('jpeg/codec/dec/mozjpeg_dec.wasm', startJpegDecoder)
      return await decodeJpeg(buffer(file), { preserveOrientation: true }) as Pixels
    },
    async encode(picture) {
      await start('jpeg/codec/enc/mozjpeg_enc.wasm', startJpegEncoder)
      return new Uint8Array(await encodeJpeg(picture as unknown as ImageData, { quality: 88 }))
    },
  }
}

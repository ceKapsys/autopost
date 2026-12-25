import { useEffect, useState } from 'react'
import { cropForInstagram } from '../../supabase/functions/_shared/crop.ts'
import { FILE_LIMITS, MB, MEDIA_LIMITS, PREVIEW_SECONDS } from '../../supabase/functions/_shared/limits.ts'
import { readVideo } from '../../supabase/functions/_shared/video.ts'
import { message } from './useLoad'
import { run, supabase } from './supabase'

export type Media = {
  id: string; storage_path: string; mime_type: string; alt_text: string; removed_at: string | null
}
export const MEDIA_COLUMNS = 'id, storage_path, mime_type, alt_text, removed_at'
export const isVideo = (m: Media) => m.mime_type.startsWith('video/')

/** What a version shows, as the database gives it. The description belongs to the version. */
export type Shown = { position: number; alt_text: string; media: Media }
export const SHOWN_COLUMNS = `version_media(position, alt_text, media(${MEDIA_COLUMNS}))`
export const inOrder = (list: Shown[]): Media[] =>
  [...list].sort((a, b) => a.position - b.position).map(v => ({ ...v.media, alt_text: v.alt_text }))

// Storage is private, so every file needs a link that works for an hour. Links are asked for together and kept.
const links = new Map<string, { url: Promise<string | undefined>; until: number }>()
let batch: { paths: string[]; answer: Promise<Record<string, string>> } | undefined

function link(path: string) {
  const kept = links.get(path)
  if (kept && kept.until > Date.now()) return kept.url
  if (!batch) {
    const paths: string[] = []
    batch = {
      paths, answer: new Promise(ok => setTimeout(ok, 10)).then(async () => {
        batch = undefined
        const files = await run(supabase.storage.from('media').createSignedUrls(paths, PREVIEW_SECONDS))
        return Object.fromEntries(files.map(f => [f.path, f.signedUrl]))
      }),
    }
  }
  batch.paths.push(path)
  const url = batch.answer.then(all => all[path] || undefined).catch(() => undefined)
  links.set(path, { url, until: Date.now() + (PREVIEW_SECONDS - 300) * 1000 })
  void url.then(u => { if (!u) links.delete(path) })
  return url
}

/** The link to a stored file, once it is there. Call `renew` when it stopped working. */
export function useMediaUrl(path: string) {
  const [url, setUrl] = useState<string>()
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let here = true
    void link(path).then(u => { if (here) setUrl(u) })
    return () => { here = false }
  }, [path, turn])
  const renew = () => { if ((links.get(path)?.until ?? 0) < Date.now()) setTurn(turn + 1) }
  return { url, renew }
}

type Ready = { blob: Blob; mime: string; ending: string; width: number; height: number; duration: number | null }

async function toJpeg(file: File, crop: boolean): Promise<Ready> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('this browser cannot read that photo. Save it as a JPEG and try again.')
  })
  const area = crop ? cropForInstagram(image.width, image.height)
    : { x: 0, y: 0, width: image.width, height: image.height }
  const scale = Math.min(1, FILE_LIMITS.photo_width / area.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(area.width * scale)
  canvas.height = Math.round(area.height * scale)
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff' // JPEG has no transparency
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height)
  image.close()
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.88))
  if (!blob) throw new Error('could not convert this photo.')
  return { blob, mime: 'image/jpeg', ending: 'jpg', width: canvas.width, height: canvas.height, duration: null }
}

/** The same check as for files from Claude. */
async function checkVideo(file: File): Promise<Ready> {
  if (file.size > MEDIA_LIMITS.video_mb * MB) throw new Error(`videos can be ${MEDIA_LIMITS.video_mb} MB at most. Compress it and try again.`)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const { mime, width, height, durationMs } = readVideo(bytes)
  return { blob: new Blob([bytes], { type: mime }), mime, ending: mime === 'video/mp4' ? 'mp4' : 'mov', width, height, duration: durationMs }
}

export async function uploadMedia(brandId: string, file: File, crop: boolean): Promise<Media> {
  const { blob, mime, ending, width, height, duration } = await (file.type.startsWith('video/') ? checkVideo(file) : toJpeg(file, crop))
    .catch(e => { throw new Error(`${file.name}: ${message(e)}`) })
  const storage_path = `${brandId}/${crypto.randomUUID()}.${ending}`
  const files = supabase.storage.from('media')
  await run(files.upload(storage_path, blob, { contentType: mime }))
  try {
    return await run(supabase.from('media')
      .insert({ brand_id: brandId, storage_path, mime_type: mime, size_bytes: blob.size, width, height, duration_ms: duration })
      .select(MEDIA_COLUMNS).single<Media>())
  } catch (e) {
    await files.remove([storage_path])
    throw e
  }
}

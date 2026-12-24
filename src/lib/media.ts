import { run, supabase } from './supabase'

export type Media = {
  id: string; storage_path: string; mime_type: string; alt_text: string; removed_at: string | null
}
export const MEDIA_COLUMNS = 'id, storage_path, mime_type, alt_text, removed_at'
export const mediaUrl = (path: string) => supabase.storage.from('media').getPublicUrl(path).data.publicUrl

const MAX_BYTES = 50 * 1024 * 1024
const MAX_WIDTH = 1440 // the widest Instagram keeps

/** The largest centred area with a shape Instagram accepts (4:5 to 1.91:1). */
export function cropForInstagram(w: number, h: number) {
  const ratio = w / h
  const width = ratio > 1.91 ? Math.floor(h * 1.91) : w
  const height = ratio < 0.8 ? Math.floor(w / 0.8) : h
  return { x: Math.floor((w - width) / 2), y: Math.floor((h - height) / 2), width, height }
}

async function toJpeg(file: File, crop: boolean) {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error(`${file.name}: this browser cannot read that photo. Save it as a JPEG and try again.`)
  })
  const area = crop ? cropForInstagram(image.width, image.height)
    : { x: 0, y: 0, width: image.width, height: image.height }
  const scale = Math.min(1, MAX_WIDTH / area.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(area.width * scale)
  canvas.height = Math.round(area.height * scale)
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff' // JPEG has no transparency
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height)
  image.close()
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.88))
  if (!blob) throw new Error(`${file.name}: could not convert this photo.`)
  return { blob, width: canvas.width, height: canvas.height }
}

async function checkVideo(file: File) {
  if (file.type !== 'video/mp4') throw new Error(`${file.name}: save the video as MP4 and try again.`)
  if (file.size > MAX_BYTES) throw new Error(`${file.name}: videos can be 50 MB at most. Compress it and try again.`)
  const video = document.createElement('video')
  const url = URL.createObjectURL(file)
  try {
    await new Promise((ok, fail) => {
      video.onloadedmetadata = ok
      video.onerror = () => fail(new Error(`${file.name}: this video cannot be read.`))
      video.preload = 'metadata'
      video.src = url
    })
    if (video.duration < 3 || video.duration > 900) throw new Error(`${file.name}: videos must be 3 seconds to 15 minutes long.`)
    return { blob: file as Blob, width: video.videoWidth || null, height: video.videoHeight || null }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function uploadMedia(brandId: string, file: File, crop: boolean): Promise<Media> {
  const video = file.type.startsWith('video/')
  const { blob, width, height } = video ? await checkVideo(file) : await toJpeg(file, crop)
  const storage_path = `${crypto.randomUUID()}/${crypto.randomUUID()}.${video ? 'mp4' : 'jpg'}`
  const mime_type = video ? 'video/mp4' : 'image/jpeg'
  const files = supabase.storage.from('media')
  await run(files.upload(storage_path, blob, { contentType: mime_type }))
  try {
    return await run(supabase.from('media')
      .insert({ brand_id: brandId, storage_path, mime_type, size_bytes: blob.size, width, height })
      .select(MEDIA_COLUMNS).single<Media>())
  } catch (e) {
    await files.remove([storage_path])
    throw e
  }
}

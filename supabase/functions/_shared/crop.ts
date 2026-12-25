import { MEDIA_LIMITS } from './limits.ts'

/** The largest centred area with a shape Instagram accepts (4:5 to 1.91:1). */
export function cropForInstagram(w: number, h: number) {
  const { instagram_tallest: tallest, instagram_widest: widest } = MEDIA_LIMITS
  const ratio = w / h
  const width = ratio > widest ? Math.floor(h * widest) : w
  const height = ratio < tallest ? Math.floor(w / tallest) : h
  return { x: Math.floor((w - width) / 2), y: Math.floor((h - height) / 2), width, height }
}

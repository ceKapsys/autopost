/** The widest Instagram keeps. */
export const MAX_WIDTH = 1440

/** The largest centred area with a shape Instagram accepts (4:5 to 1.91:1). */
export function cropForInstagram(w: number, h: number) {
  const ratio = w / h
  const width = ratio > 1.91 ? Math.floor(h * 1.91) : w
  const height = ratio < 0.8 ? Math.floor(w / 0.8) : h
  return { x: Math.floor((w - width) / 2), y: Math.floor((h - height) / 2), width, height }
}

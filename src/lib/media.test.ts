import { expect, it, vi } from 'vitest'

vi.mock('./supabase', () => ({ run: vi.fn(), supabase: {} }))
import { cropForInstagram } from './media'

it.each([
  [1080, 1080, 1080, 1080],
  [3024, 4032, 3024, 3780], // a phone photo, 3:4
  [1080, 1920, 1080, 1350],
  [4000, 1000, 1910, 1000],
])('crops %i×%i to %i×%i, centred', (w, h, width, height) => {
  const c = cropForInstagram(w, h)
  expect(c).toEqual({ width, height, x: Math.floor((w - width) / 2), y: Math.floor((h - height) / 2) })
  expect(c.width / c.height).toBeGreaterThanOrEqual(0.8)
  expect(c.width / c.height).toBeLessThanOrEqual(1.91)
})

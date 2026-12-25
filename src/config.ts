import { MB } from '../supabase/functions/_shared/limits.ts'

export { APP_NAME } from '../supabase/functions/_shared/config.ts'
export { MB }
export const DEFAULT_TIMEZONE = 'Asia/Dhaka'

/** Free limits, and the share of them at which to warn. Sources are in docs/LIMITS.md. */
export const LIMITS = { database: 500 * MB, storage: 1024 * MB, calls: 500_000, instagramPerDay: 50 }
export const NEARLY_FULL = 0.7

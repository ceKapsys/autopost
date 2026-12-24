import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

export const configured = Boolean(url && key)
export const supabase = createClient(url || 'http://localhost', key || 'missing')
export const connectorUrl = `${url}/functions/v1/mcp`
export const go = (to: string) => window.location.assign(to)

/** Unwraps a Supabase result, turning its error object into a thrown Error. */
export async function run<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>) {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data as NonNullable<T>
}

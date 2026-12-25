import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

export const configured = Boolean(url && key)
export const supabase = createClient(url || 'http://localhost', key || 'missing', {
  // Sign-in is by password only. Facebook and LinkedIn return with "code" or "error" in the address, which the
  // library would otherwise take for a failed sign-in of its own.
  auth: { detectSessionInUrl: false },
})
export const connectorUrl = `${url}/functions/v1/mcp`
export const go = (to: string) => window.location.assign(to)

/** Calls the function that connects accounts. It answers a problem with a sentence for the owner. */
export async function askConnect<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('connect', { body })
  if (!error) return data as T
  const told = await (error.context as Response | undefined)?.json?.().catch(() => null) as { error?: string } | null | undefined
  throw new Error(told?.error ?? 'Could not reach the server. Check that the functions are deployed (docs/SETUP.md), then try again.')
}

/** Unwraps a Supabase result, turning its error object into a thrown Error. */
export async function run<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>) {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data as NonNullable<T>
}

import { useCallback, useEffect, useRef, useState } from 'react'

export type Load<T> = { data?: T; error?: string; loading: boolean; reload: () => Promise<void> }

/** Loads on mount and on reload(); keeps old data on screen while refreshing. */
export function useLoad<T>(fn: () => Promise<T>): Load<T> {
  const latest = useRef(fn)
  latest.current = fn
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true })
  const reload = useCallback(async () => {
    set(s => ({ ...s, loading: true, error: undefined }))
    try {
      const data = await latest.current()
      set({ data, loading: false })
    } catch (e) {
      set(s => ({ ...s, loading: false, error: message(e) }))
    }
  }, [])
  useEffect(() => { void reload() }, [reload])
  return { ...state, reload }
}

export const message = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e)
  return /failed to fetch|networkerror|load failed/i.test(m)
    ? 'Could not reach the server. Check your connection and try again.'
    : m
}

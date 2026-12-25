import { useState } from 'react'
import { message } from './useLoad'

/** Sent after anything was changed, so that the counts in the menu stay right. */
export const CHANGED = 'something-changed'

/** Runs one action at a time and keeps its error for display. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  async function act(fn: () => Promise<unknown>) {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
      window.dispatchEvent(new Event(CHANGED))
    } catch (e) { setError(message(e)) }
    setBusy(false)
  }
  return { busy, error, act }
}

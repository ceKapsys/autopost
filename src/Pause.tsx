import { createContext, type ReactNode, useContext, useState } from 'react'
import { run, supabase } from './lib/supabase'
import { type Load, message, useLoad } from './lib/useLoad'

type Settings = { paused: boolean }
const Ctx = createContext<Load<Settings> | null>(null)

export function PauseProvider({ children }: { children: ReactNode }) {
  const load = useLoad(() => run(supabase.from('app_settings').select('paused').single<Settings>()))
  return <Ctx value={load}>{children}</Ctx>
}

export function PauseButton() {
  const load = useContext(Ctx)!
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const paused = load.data?.paused

  async function toggle() {
    if (paused && !confirm('Resume publishing and replies? Approved posts that are due will go out.')) return
    setBusy(true)
    setError(undefined)
    try {
      // If the current state could not be loaded, the button still pauses.
      await run(supabase.from('app_settings').update({ paused: !paused }).eq('id', true).select().single())
      await load.reload()
    } catch (e) {
      setError(`${paused ? 'Still paused' : 'Not paused'}: ${message(e)}`)
    }
    setBusy(false)
  }

  return (
    <>
      <button className={`btn ${paused ? 'btn-primary' : 'btn-stop'}`} disabled={busy} onClick={toggle}>
        {paused ? 'Resume' : 'Pause everything'}
      </button>
      {error && <p role="alert" className="basis-full text-sm text-stop">{error}</p>}
    </>
  )
}

export function PausedBanner() {
  if (!useContext(Ctx)!.data?.paused) return null
  return (
    <p role="status" className="bg-stop px-4 py-2 text-center font-medium text-white">
      Everything is paused. No posts or replies will go out.
    </p>
  )
}

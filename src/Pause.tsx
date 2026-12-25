import { Pause, Play } from 'lucide-react'
import { createContext, type ReactNode, useContext, useState } from 'react'
import { Button } from '@/components/ui/button'
import { run, supabase } from './lib/supabase'
import { type Load, message, useLoad } from './lib/useLoad'
import { Confirm } from './ui'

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

  async function set(value: boolean) {
    setBusy(true)
    setError(undefined)
    try {
      await run(supabase.from('app_settings').update({ paused: value }).eq('id', true).select().single())
      await load.reload()
    } catch (e) {
      setError(`${value ? 'Not paused' : 'Still paused'}: ${message(e)}`)
    }
    setBusy(false)
  }

  return (
    <>
      {paused ? (
        <Confirm title="Resume publishing and replies?" action="Yes, resume" onConfirm={() => void set(false)}
          trigger={<Button disabled={busy}><Play aria-hidden />Resume</Button>}>
          Approved posts and replies that are due will go out right away.
        </Confirm>
      ) : (
        // If the current state could not be loaded, the button still pauses.
        <Button variant="stop" disabled={busy} aria-label="Pause everything" onClick={() => void set(true)}><Pause aria-hidden />Pause<span className="-ml-1 max-sm:hidden">everything</span></Button>
      )}
      {error && <p role="alert" className="basis-full text-right text-sm text-stop">{error}</p>}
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

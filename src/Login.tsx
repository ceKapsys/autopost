import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { APP_NAME } from './config'
import { supabase } from './lib/supabase'
import { message } from './lib/useLoad'
import { ErrorNote, Field, PolicyLinks } from './ui'

export function Login() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true)
    setError(undefined)
    const { error } = await supabase.auth.signInWithPassword({
      email: String(f.get('email')).trim(),
      password: String(f.get('password')),
    })
    if (error) setError(error.code === 'invalid_credentials' ? 'Wrong email or password.' : message(error))
    setBusy(false)
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div aria-hidden="true" className="relative overflow-hidden bg-primary text-primary-foreground max-lg:hidden">
        <Cancelled />
      </div>
      <main className="mx-auto flex w-full max-w-sm flex-col justify-center gap-6 px-5 py-10">
        <h1 className="text-3xl font-semibold tracking-[-0.02em]">{APP_NAME}</h1>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email"><Input name="email" type="email" autoComplete="username" required /></Field>
          <Field label="Password"><Input name="password" type="password" autoComplete="current-password" required /></Field>
          {error && <ErrorNote text={error} />}
          <Button className="w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
        </form>
        <PolicyLinks />
      </main>
    </div>
  )
}

/** A postmark with its wavy lines, as on a letter that is on its way. */
const Cancelled = () => (
  <svg viewBox="0 0 640 400" className="absolute top-1/2 left-[-8%] w-[125%] -translate-y-1/2 -rotate-8" fill="none" stroke="currentColor">
    <circle cx="200" cy="200" r="130" strokeWidth="3" />
    <circle cx="200" cy="200" r="118" strokeWidth="1.5" opacity=".6" />
    <path d="M98 168h204M98 232h204" strokeWidth="2" opacity=".7" />
    <text x="200" y="216" textAnchor="middle" fill="currentColor" stroke="none" fontSize="44" fontWeight="600">8:10 pm</text>
    <text x="200" y="138" textAnchor="middle" fill="currentColor" stroke="none" fontSize="24" opacity=".85">Thu</text>
    <text x="200" y="272" textAnchor="middle" fill="currentColor" stroke="none" fontSize="24" opacity=".85">24 Dec</text>
    {[128, 164, 200, 236, 272].map(y => (
      <path key={y} d={`M${330 + Math.abs(y - 200) * -0.35} ${y}q28 -22 56 0t56 0t56 0t56 0t56 0t56 0`} strokeWidth="3" opacity=".55" />
    ))}
  </svg>
)

import { type FormEvent, useState } from 'react'
import { APP_NAME } from './config'
import { supabase } from './lib/supabase'
import { message } from './lib/useLoad'
import { ErrorNote, PolicyLinks } from './ui'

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
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-5 px-5">
      <h1 className="text-3xl font-semibold">{APP_NAME}</h1>
      <form onSubmit={submit} className="space-y-4">
        <label className="block space-y-1">
          <span className="font-medium">Email</span>
          <input className="field" name="email" type="email" autoComplete="username" required />
        </label>
        <label className="block space-y-1">
          <span className="font-medium">Password</span>
          <input className="field" name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && <ErrorNote text={error} />}
        <button className="btn btn-primary w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <PolicyLinks />
    </main>
  )
}

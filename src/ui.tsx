import type { ReactNode } from 'react'
import type { Load } from './lib/useLoad'

export function Page({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <main className={`mx-auto w-full space-y-4 px-4 py-5 ${wide ? 'max-w-6xl' : 'max-w-3xl'}`}>
      <h1 className="text-2xl font-semibold">{title}</h1>
      {children}
    </main>
  )
}

export function ErrorNote({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-stop-soft p-4 text-stop">
      <p>{text}</p>
      {retry && <button className="btn btn-stop" onClick={retry}>Try again</button>}
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-4 py-4 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-muted">{children}</div>}
    </div>
  )
}

/** One place for loading, error and loaded states. */
export function Loaded<T>({ load, children }: { load: Load<T>; children: (data: T) => ReactNode }) {
  return (
    <>
      {load.error && <ErrorNote text={load.error} retry={() => void load.reload()} />}
      {load.data !== undefined
        ? children(load.data)
        : load.loading && <p role="status" className="py-8 text-center text-muted">Loading…</p>}
    </>
  )
}

export function Switch({ label, hint, checked, disabled, onChange }: {
  label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-1">
      <span>
        <span className="block font-medium">{label}</span>
        {hint && <span className="block text-sm text-muted">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="size-6 shrink-0 accent-brand"
        checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
    </label>
  )
}

/** The public pages, which are plain files outside this app. */
export const PolicyLinks = () => (
  <nav aria-label="Policies" className="flex flex-wrap gap-x-4 text-sm">
    {[['/privacy', 'Privacy Policy'], ['/terms', 'Terms of Service'], ['/data-deletion', 'Data deletion']].map(([to, label]) => (
      <a key={to} href={to} className="inline-flex min-h-11 items-center text-muted underline">{label}</a>
    ))}
  </nav>
)

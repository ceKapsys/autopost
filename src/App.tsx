import type { Session } from '@supabase/supabase-js'
import { type ReactNode, useEffect, useState } from 'react'
import { NavLink, Outlet, Route, Routes } from 'react-router'
import { APP_NAME } from './config'
import { configured, run, supabase } from './lib/supabase'
import { useLoad } from './lib/useLoad'
import { Login } from './Login'
import { PauseButton, PausedBanner, PauseProvider } from './Pause'
import { Approvals } from './screens/Approvals'
import { Calendar } from './screens/Calendar'
import { Comments } from './screens/Comments'
import { Compose } from './screens/Compose'
import { Connect } from './screens/Connect'
import { Consent } from './screens/Consent'
import { Settings } from './screens/Settings'
import { Today } from './screens/Today'
import { Usage } from './screens/Usage'
import { Empty, Loaded, Page } from './ui'

const NAV = [
  ['/', 'Today', 'M4 11l8-7 8 7v9h-5v-6H9v6H4z'],
  ['/calendar', 'Calendar', 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4'],
  ['/compose', 'Compose', 'M4 20l1-5L16 4l4 4L9 19z'],
  ['/approvals', 'Approvals', 'M4 13l5 5L20 6'],
  ['/comments', 'Comments', 'M4 5h16v11H10l-5 4v-4H4z'],
  ['/settings', 'Settings', 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4v6M9 14v6'],
] as const

export function App() {
  const [session, setSession] = useState<Session | null>()

  useEffect(() => {
    if (!configured) return
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (!configured) {
    return (
      <Page title={APP_NAME}>
        <Empty title="Not connected to a database yet">
          Connect Supabase in Vercel, or set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY. Then deploy again:
          a new value only takes effect in a new deployment. The steps are in docs/SETUP.md.
        </Empty>
      </Page>
    )
  }
  if (session === undefined) return <p role="status" className="p-8 text-center text-muted">Loading…</p>
  if (!session) return <Login />
  return (
    <OwnerOnly key={session.user.id}>
      <PauseProvider>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Today />} />
            <Route path="calendar" element={<Calendar />} />
            <Route path="compose" element={<Compose key="new" />} />
            <Route path="compose/:id" element={<Compose />} />
            <Route path="approvals" element={<Approvals />} />
            <Route path="comments" element={<Comments />} />
            <Route path="settings" element={<Settings />} />
            <Route path="usage" element={<Usage />} />
            <Route path="connect" element={<Connect />} />
            <Route path="oauth/consent" element={<Consent />} />
            <Route path="*" element={<Page title="Page not found"><NavLink className="btn" to="/">Go to Today</NavLink></Page>} />
          </Route>
        </Routes>
      </PauseProvider>
    </OwnerOnly>
  )
}

/** The database enforces access; this only explains an otherwise empty screen. */
function OwnerOnly({ children }: { children: ReactNode }) {
  const load = useLoad(() => run(supabase.rpc('am_i_owner')))
  return (
    <Loaded load={load}>
      {ok => ok ? children : (
        <Page title="No access">
          <Empty title="This address is not on the allow list">
            <button className="btn mt-3" onClick={() => void supabase.auth.signOut()}>Sign out</button>
          </Empty>
        </Page>
      )}
    </Loaded>
  )
}

function Shell() {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <nav aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-10 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] md:sticky md:top-0 md:h-dvh md:w-52 md:flex-col md:gap-1 md:border-t-0 md:border-r md:p-3">
        <p className="hidden px-3 py-2 text-xl font-semibold md:block">{APP_NAME}</p>
        {NAV.map(([to, label, d]) => (
          <NavLink key={to} to={to} end={to === '/'}
            className={({ isActive }) =>
              `flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] md:min-h-11 md:flex-none md:flex-row md:justify-start md:gap-3 md:rounded-lg md:px-3 md:text-base ${isActive ? 'font-semibold text-brand md:bg-brand-soft' : 'text-muted'}`}>
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="min-w-0 flex-1 pb-24 md:pb-6">
        <header className="sticky top-0 z-10 border-b border-line bg-page">
          <PausedBanner />
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 md:justify-end">
            <span className="font-semibold md:hidden">{APP_NAME}</span>
            <PauseButton />
          </div>
        </header>
        <Outlet />
      </div>
    </div>
  )
}

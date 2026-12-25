import type { Session } from '@supabase/supabase-js'
import { LogOut } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { Link, Outlet, Route, Routes, useLocation } from 'react-router'
import { CalendarDaysIcon, CheckCheckIcon, HomeIcon, MessageCircleIcon, SettingsIcon, SquarePenIcon } from '@/components/motion/icons'
import { PhoneBar, type SidebarItem, SidebarNav } from '@/components/motion/sidebar-nav'
import { ToastStack } from '@/components/motion/toast-stack'
import { Button } from '@/components/ui/button'
import { APP_NAME } from './config'
import { configured, run, supabase } from './lib/supabase'
import { CHANGED } from './lib/useAction'
import { useLoad } from './lib/useLoad'
import { useMedia } from './lib/useMedia'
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
import { Empty, Loaded, Page, toasts, TopBar } from './ui'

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
      <Page title={APP_NAME} width="mx-auto max-w-2xl">
        <Empty title="Not connected to a database yet">
          Connect Supabase in Vercel, or set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY. Then deploy again:
          a new value only takes effect in a new deployment. The steps are in docs/SETUP.md.
        </Empty>
      </Page>
    )
  }
  if (session === undefined) return <p role="status" className="grid min-h-dvh place-items-center text-muted-foreground">Loading…</p>
  if (!session) return <Login />
  return (
    <OwnerOnly key={session.user.id}>
      <PauseProvider>
        <Routes>
          <Route element={<Shell email={session.user.email} />}>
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
            <Route path="*" element={<Page title="Page not found"><Button asChild><Link to="/">Go to Today</Link></Button></Page>} />
          </Route>
        </Routes>
      </PauseProvider>
    </OwnerOnly>
  )
}

/** The database enforces access; this only explains an otherwise empty screen. */
function OwnerOnly({ children }: { children: ReactNode }) {
  const load = useLoad(() => run(supabase.rpc('am_i_owner')))
  if (load.data) return children
  return (
    <div className="mx-auto max-w-2xl p-4 md:pt-24">
      <Loaded load={load} lines={1}>
        {() => (
          <Page title="No access">
            <Empty title="This address is not on the allow list">
              <Button variant="outline" className="mt-4" onClick={() => void supabase.auth.signOut()}>Sign out</Button>
            </Empty>
          </Page>
        )}
      </Loaded>
    </div>
  )
}

/** How much waits, for the menu. Silent when it cannot be read: each screen shows its own errors. */
function useCounts() {
  const [counts, setCounts] = useState({ approvals: 0, comments: 0 })
  const { pathname } = useLocation()
  useEffect(() => {
    const count = async () => {
      const head = { count: 'exact', head: true } as const
      const [posts, replies, comments] = await Promise.all([
        supabase.from('post_targets').select('id', head).eq('status', 'pending_approval'),
        supabase.from('reply_drafts').select('id', head).eq('status', 'pending_approval'),
        supabase.from('comments').select('id', head).in('status', ['new', 'drafted']),
      ])
      setCounts({ approvals: (posts.count ?? 0) + (replies.count ?? 0), comments: comments.count ?? 0 })
    }
    const safely = () => void count().catch(() => {})
    safely()
    window.addEventListener(CHANGED, safely)
    window.addEventListener('focus', safely)
    return () => { window.removeEventListener(CHANGED, safely); window.removeEventListener('focus', safely) }
  }, [pathname])
  return counts
}

const Logo = () => (
  <svg viewBox="0 0 32 32" className="size-7" aria-hidden="true">
    <rect width="32" height="32" rx="8" className="fill-primary" />
    <path d="M8 17.5l5.5 5.5L24 10" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

function Shell({ email }: { email?: string }) {
  const counts = useCounts()
  const { pathname } = useLocation()
  const phone = useMedia('(max-width: 767px)')
  const narrow = useMedia('(max-width: 1099px)')
  const [folded, setFolded] = useState(() => localStorage.getItem('menu') === 'folded')
  const [bar, setBar] = useState<HTMLElement | null>(null)

  const items: SidebarItem[] = [
    { to: '/', label: 'Today', icon: HomeIcon },
    { to: '/calendar', label: 'Calendar', icon: CalendarDaysIcon },
    { to: '/compose', label: 'Compose', icon: SquarePenIcon },
    { to: '/approvals', label: 'Approvals', icon: CheckCheckIcon, badge: counts.approvals },
    { to: '/comments', label: 'Comments', icon: MessageCircleIcon, badge: counts.comments },
    { to: '/settings', label: 'Settings', icon: SettingsIcon },
  ]
  const at = `/${pathname.split('/')[1]}`
  const value = ['/usage', '/connect'].includes(at) ? '/settings' : at
  const collapsed = folded || narrow

  return (
    <div className="flex min-h-dvh">
      {phone ? <PhoneBar items={items} value={value} /> : (
        <div className="sticky top-0 z-30 h-dvh shrink-0 border-r">
          <SidebarNav brand={APP_NAME} logo={<Logo />} items={items} value={value} collapsed={collapsed}
            onCollapsedChange={v => { setFolded(v); localStorage.setItem('menu', v ? 'folded' : 'open') }}
            footTip={email ? `Signed in as ${email}` : 'Sign out'}
            foot={(
              <div className="flex w-[224px] items-center gap-1">
                <Button variant="ghost" size="icon" className="text-muted-foreground" aria-label="Sign out" title={collapsed ? undefined : 'Sign out'}
                  onClick={() => void supabase.auth.signOut()}><LogOut className="size-[18px]" /></Button>
                <span className="min-w-0 truncate text-sm text-muted-foreground">{email}</span>
              </div>
            )} />
        </div>
      )}
      <div className="min-w-0 flex-1 max-md:pb-24">
        <header className="sticky top-0 z-20 border-b bg-background">
          <PausedBanner />
          <div className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 md:px-8 max-md:min-h-14">
            <div ref={setBar} className="flex min-w-0 flex-1 items-center gap-x-3" />
            <PauseButton />
          </div>
        </header>
        <TopBar value={bar}><Outlet /></TopBar>
      </div>
      <ToastStack ref={toasts} className="fixed right-6 bottom-6 z-50 max-md:inset-x-4 max-md:bottom-24 max-md:mx-auto max-md:w-auto max-md:max-w-sm" />
    </div>
  )
}

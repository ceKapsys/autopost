import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string } }, owner: true, paused: false, fail: '' as string,
  updates: [] as unknown[], rows: {} as Record<string, unknown[]>, calls: [] as unknown[],
  usage: null as unknown, auth: null as unknown, grants: { data: [] as unknown, error: null as unknown },
}))

vi.mock('./lib/supabase', async () => {
  const query = (table: string) => {
    let change: Record<string, unknown> | undefined
    const result = () => {
      if (state.fail === table) return { data: null, count: null, error: { message: 'Boom' } }
      if (change) { state.updates.push(change); Object.assign(state, change) }
      return { data: table === 'app_settings' ? { paused: state.paused } : state.rows[table] ?? [], count: 0, error: null }
    }
    const q: any = new Proxy({}, {
      get: (_t, k) => {
        if (k === 'then') return (ok: any, no: any) => Promise.resolve(result()).then(ok, no)
        return (arg: any) => { if (k === 'update') change = arg; return q }
      },
    })
    return q
  }
  const record = (name: string) => async (arg: unknown) => { state.calls.push([name, arg]); return { data: {}, error: null } }
  return {
    configured: true,
    connectorUrl: 'https://project.test/functions/v1/mcp',
    go: (to: string) => { state.calls.push(['go', to]) },
    run: async (p: any) => { const { data, error } = await p; if (error) throw new Error(error.message); return data },
    supabase: {
      from: query,
      rpc: async (fn: string, args?: unknown) => {
        if (fn === 'usage_report') return state.usage ? { data: state.usage, error: null } : { data: null, error: { message: 'No figures' } }
        if (fn !== 'am_i_owner') state.calls.push([fn, args])
        return { data: fn === 'am_i_owner' ? state.owner : null, error: null }
      },
      auth: {
        getSession: async () => ({ data: { session: state.session } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        signInWithPassword: async () => ({ error: { code: 'invalid_credentials', message: 'x' } }),
        signOut: vi.fn(),
        oauth: {
          getAuthorizationDetails: async () => ({ data: state.auth, error: null }),
          approveAuthorization: record('approve'), denyAuthorization: record('deny'),
          listGrants: async () => state.grants,
          revokeGrant: async (a: unknown) => { state.calls.push(['revoke', a]); state.grants = { data: [], error: null }; return { data: {}, error: null } },
        },
      },
    },
  }
})

import { App } from './App'
import { moveToDay } from './screens/Calendar'
const open = (path = '/') => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)

beforeEach(() => Object.assign(state, { session: { user: { id: 'u' } }, owner: true, paused: false, fail: '', updates: [], rows: {}, calls: [], usage: null, auth: null, grants: { data: [], error: null } }))
afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('asks for sign-in and explains a wrong password', async () => {
  state.session = null
  open()
  await userEvent.type(await screen.findByLabelText('Email'), 'a@example.test')
  await userEvent.type(screen.getByLabelText('Password'), 'wrong')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect((await screen.findByRole('alert')).textContent).toContain('Wrong email or password')
  expect(screen.queryByText(/sign up/i)).toBeNull()
})

it('shows nothing to someone who is not the owner', async () => {
  state.owner = false
  open()
  expect(await screen.findByText(/not on the allow list/)).toBeTruthy()
  expect(screen.queryByRole('navigation')).toBeNull()
})

it.each(['/', '/calendar', '/compose', '/approvals', '/comments', '/settings', '/nowhere'])(
  'has the pause button on %s', async path => {
    open(path)
    expect(await screen.findByRole('button', { name: 'Pause everything' })).toBeTruthy()
  })

it('pauses in one tap but confirms before resuming', async () => {
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(false)
  open()
  await userEvent.click(await screen.findByRole('button', { name: 'Pause everything' }))
  expect(ask).not.toHaveBeenCalled()
  expect(await screen.findByText(/Everything is paused/)).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
  expect(ask).toHaveBeenCalled()
  expect(state.updates).toEqual([{ paused: true }])
})

it('says so when pausing fails', async () => {
  open()
  const button = await screen.findByRole('button', { name: 'Pause everything' })
  state.fail = 'app_settings'
  await userEvent.click(button)
  expect(await screen.findByText('Not paused: Boom')).toBeTruthy()
})

it('shows empty and error states', async () => {
  open()
  expect(await screen.findByText('Nothing waiting')).toBeTruthy()
  cleanup()
  state.fail = 'post_targets'
  open()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy())
})

const waiting = (id: string, problem: string | null, revision = 1) => ({
  id, post_id: `post-${id}`, account_id: 'a', final_text: `Text ${id}`, scheduled_at: '2026-12-24T14:10:00Z',
  status: 'pending_approval', revision, last_error: null, problem,
  accounts: { id: 'a', name: 'Page', platform: 'facebook', brands: { id: 'b', name: 'B', timezone: 'Asia/Dhaka' } },
  posts: { title: '', link_url: null, created_by: 'claude', post_media: [] },
})

it('approves exactly the versions on screen, and never one with a problem', async () => {
  state.rows.post_targets = [waiting('1', null, 4), waiting('2', 'Fill in the parts marked [CONFIRM].'), waiting('3', null, 7)]
  open('/approvals')
  await userEvent.click(await screen.findByLabelText('Select all that are ready'))
  const single = screen.getAllByRole('button', { name: 'Approve' }) as HTMLButtonElement[]
  expect(single.map(b => b.disabled)).toEqual([false, true, false])
  await userEvent.click(screen.getByRole('button', { name: 'Approve 2 selected' }))
  expect(state.calls).toEqual([['approve_targets', { items: [{ id: '1', revision: 4 }, { id: '3', revision: 7 }] }]])
})

it('moves a post to another day at the same local time', () => {
  expect(moveToDay('2026-12-24T14:10:00Z', '2026-12-30', 'Asia/Dhaka')).toBe('2026-12-30T14:10:00.000Z')
  expect(moveToDay('2027-03-14T01:10:00Z', '2027-03-14', 'America/New_York')).toBe('2027-03-15T00:10:00.000Z')
})

const comment = (status: string, draft?: Record<string, unknown>, over = {}) => ({
  id: 'c1', platform_comment_id: 'pc1', parent_platform_comment_id: null, author_name: 'Rina', text: 'দাম কত?',
  commented_at: '2026-12-24T14:10:00Z', category: 'lead', status, flag_reason: null,
  accounts: { id: 'a', name: 'Page', status: 'active', brands: { id: 'b', timezone: 'Asia/Dhaka' } }, post_targets: { final_text: 'My post' },
  reply_drafts: draft ? [{ id: 'd1', text: 'Old', source: 'claude', status: 'pending_approval', revision: 3, approved_by: null, last_error: null, created_at: '1', sent_at: null, ...draft }] : [],
  ...over,
})

it('approves exactly the reply text on screen, with its revision', async () => {
  state.rows.comments = [comment('drafted', {})]
  open('/approvals')
  const box = await screen.findByLabelText('Drafted by Claude')
  await userEvent.clear(box)
  await userEvent.type(box, 'New')
  await userEvent.click(screen.getByRole('button', { name: 'Approve and send' }))
  expect(state.calls).toEqual([['save_reply', { p_comment: 'c1', p_text: 'New', p_approve: true, p_reply: 'd1', p_revision: 3 }]])
})

it('cannot send an empty reply, and warns on a sensitive comment', async () => {
  state.rows.brands = [{ id: 'b', name: 'B', timezone: 'Asia/Dhaka' }]
  state.rows.comments = [comment('new', undefined, { category: 'sensitive' })]
  open('/comments')
  expect((await screen.findByRole('button', { name: 'Approve and send' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/Don't confirm that they are a patient/)).toBeTruthy()
})

const asked = (redirect_uri = 'https://claude.ai/api/mcp/auth_callback') => ({
  authorization_id: 'a1', redirect_uri, client: { id: 'c', name: 'Claude' }, user: { id: 'u', email: 'me@example.test' }, scope: 'email',
})
it('asks before connecting Claude, and says what it cannot do', async () => {
  state.auth = asked()
  open('/oauth/consent?authorization_id=a1')
  expect(await screen.findByText('approve, publish or send anything')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(state.calls).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Allow' }))
  expect(state.calls).toEqual([['approve', 'a1']])
})
it('warns when the request would not go back to Claude, and can refuse', async () => {
  state.auth = asked('https://claude.ai.evil.test/cb')
  open('/oauth/consent?authorization_id=a1')
  expect((await screen.findByRole('alert')).textContent).toMatch(/not Claude's address/)
  await userEvent.click(screen.getByRole('button', { name: 'Refuse' }))
  expect(state.calls).toEqual([['deny', 'a1']])
})
it('goes straight back when Claude was allowed before, and needs a sign-in either way', async () => {
  state.auth = { redirect_url: 'https://claude.ai/done' }
  open('/oauth/consent?authorization_id=a1')
  await waitFor(() => expect(state.calls).toEqual([['go', 'https://claude.ai/done']]))
  cleanup()
  state.session = null
  open('/oauth/consent?authorization_id=a1')
  expect(await screen.findByLabelText('Password')).toBeTruthy()
})
it('shows the Claude connection and disconnects it', async () => {
  state.grants = { data: [{ client: { id: 'c1', name: 'Claude' }, scopes: ['email'], granted_at: '2026-12-24T10:00:00Z' }], error: null }
  open('/settings')
  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Claude' }))
  expect(state.calls).toContainEqual(['revoke', { clientId: 'c1' }])
  expect(await screen.findByText(/^Not connected/)).toBeTruthy()
})

const MB = 1024 ** 2
const usage = (over = {}) => ({ database: 45 * MB, storage: 100 * MB, calls: 1234, instagram: [{ id: 'i', name: 'Shop', published: 2 }],
  last_backup_at: '2026-12-24T10:00:00Z', backup_due: false, ...over })
it('shows use against each free limit, and warns from 70%', async () => {
  state.usage = usage({ storage: 0.7 * 1024 * MB })
  open('/usage')
  const full = await screen.findByRole('meter', { name: 'Photos and videos' })
  expect(full.getAttribute('aria-valuetext')).toBe('717 MB of 1,024 MB')
  expect(screen.getAllByText(/^Nearly full/)).toHaveLength(1)
  expect(screen.getByText('1,234 of 500,000')).toBeTruthy()
  expect(screen.getByText('2 of 50')).toBeTruthy()
  expect(screen.getByText('Last backup: Thu 24 Dec, 4:00 pm')).toBeTruthy()
})
it('mentions a full limit or a late backup on Today, and stays quiet otherwise', async () => {
  state.usage = usage({ calls: 400_000, backup_due: true, last_backup_at: null })
  open()
  expect(await screen.findByText('Function calls this month: 80% of the free limit used')).toBeTruthy()
  expect(screen.getByRole('link', { name: /No backup has been made yet/ }).getAttribute('href')).toBe('/usage')
  cleanup()
  state.usage = usage()
  open()
  await screen.findByText('Nothing waiting')
  expect(screen.queryByText(/free limit|backup/)).toBeNull()
  cleanup()
  state.usage = null // the figures cannot be read
  open()
  expect(await screen.findByText('Nothing waiting')).toBeTruthy()
})

it('keeps restored posts out of bulk approval', async () => {
  const note = 'Restored from a backup made on 24 Dec 2026.'
  state.rows.post_targets = [waiting('1', null), waiting('2', null), { ...waiting('3', null), last_error: note }]
  open('/approvals')
  await userEvent.click(await screen.findByLabelText('Select all that are ready'))
  expect(screen.getByText(note)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Approve 2 selected' })).toBeTruthy()
})

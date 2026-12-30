import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string } }, owner: true, paused: false, fail: '' as string,
  updates: [] as unknown[], rows: {} as Record<string, unknown[]>, calls: [] as unknown[],
  claudeApproves: false, usage: null as unknown, auth: null as unknown, connect: {} as unknown, found: [] as unknown, grants: { data: [] as unknown, error: null as unknown },
}))

vi.mock('./lib/supabase', async () => {
  const query = (table: string) => {
    let change: Record<string, unknown> | undefined, removing = false
    const result = () => {
      if (state.fail === table) return { data: null, count: null, error: { message: 'Boom' } }
      if (change) { state.updates.push(change); Object.assign(state, change) }
      return { data: table === 'app_settings' ? { paused: state.paused } : state.rows[table] ?? [], count: 0, error: null }
    }
    const q: any = new Proxy({}, {
      get: (_t, k) => {
        if (k === 'then') return (ok: any, no: any) => Promise.resolve(result()).then(ok, no)
        return (...args: any[]) => {
          const [arg] = args
          if (k === 'update') change = arg
          if (k === 'insert') state.calls.push(['insert', table, arg])
          if (k === 'delete') removing = true
          if (k === 'in' && (change || removing)) state.calls.push([removing ? 'delete' : 'update', table, args[1]])
          return q
        }
      },
    })
    return q
  }
  const record = (name: string) => async (arg: unknown) => { state.calls.push([name, arg]); return { data: {}, error: null } }
  return {
    configured: true,
    connectorUrl: 'https://project.test/functions/v1/mcp',
    go: (to: string) => { state.calls.push(['go', to]) },
    askConnect: async (body: { action: string }) => {
      state.calls.push(['connect', body])
      if (state.connect instanceof Error) throw state.connect
      return state.connect
    },
    run: async (p: any) => { const { data, error } = await p; if (error) throw new Error(error.message); return data },
    supabase: {
      from: query,
      rpc: async (fn: string, args?: unknown) => {
        if (fn === 'usage_report') return state.usage ? { data: state.usage, error: null } : { data: null, error: { message: 'No figures' } }
        if (fn === 'list_found_accounts') return { data: state.found, error: null }
        if (fn === 'free_slots') return { data: [], error: null }
        if (fn === 'storage_used') return { data: 0, error: null }
        if (fn === 'claude_approval') {
          if (args) { state.calls.push([fn, args]); state.claudeApproves = (args as { p_on: boolean }).p_on }
          return { data: state.claudeApproves, error: null }
        }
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

beforeEach(() => Object.assign(state, { session: { user: { id: 'u' } }, owner: true, paused: false, fail: '', updates: [], rows: {}, calls: [], usage: null, auth: null, connect: {}, found: [], grants: { data: [], error: null } }))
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
  open()
  await userEvent.click(await screen.findByRole('button', { name: 'Pause everything' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(await screen.findByText(/Everything is paused/)).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
  expect(state.updates).toEqual([{ paused: true }])
  await userEvent.click(await screen.findByRole('button', { name: 'Resume' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Yes, resume' }))
  await waitFor(() => expect(state.updates).toEqual([{ paused: true }, { paused: false }]))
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
  expect(await screen.findByText('Nothing to approve or answer.')).toBeTruthy()
  cleanup()
  state.fail = 'post_targets'
  open()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy())
})

const waiting = (id: string, problem: string | null, revision = 1) => ({
  id, post_id: `post-${id}`, account_id: 'a', final_text: `Text ${id}`, scheduled_at: '2026-12-24T14:10:00Z',
  status: 'pending_approval', revision, last_error: null, problem,
  accounts: { id: 'a', name: 'Page', platform: 'facebook', brands: { id: 'b', name: 'B', timezone: 'Asia/Dhaka' } },
  posts: { title: '', link_url: null, created_by: 'claude' }, version_media: [],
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
  expect(await screen.findByText('publish or send anything')).toBeTruthy()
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
it('lets the owner turn on approving from a Claude chat, which is off at first', async () => {
  open('/settings')
  const box = await screen.findByRole('switch', { name: /approve posts in a Claude chat/ })
  expect(box.getAttribute('aria-checked')).toBe('false')
  await userEvent.click(box)
  await waitFor(() => expect(box.getAttribute('aria-checked')).toBe('true'))
  expect(state.calls).toEqual([['claude_approval', { p_on: true }]])
})
it('shows the Claude connection and disconnects it', async () => {
  state.grants = { data: [{ client: { id: 'c1', name: 'Claude' }, scopes: ['email'], granted_at: '2026-12-24T10:00:00Z' }], error: null }
  open('/settings')
  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Claude' }))
  expect(state.calls).toContainEqual(['revoke', { clientId: 'c1' }])
  expect(await screen.findByText(/^Not connected/)).toBeTruthy()
})

it('adds a second posting time to every day at once, and skips days that have it', async () => {
  state.rows = {
    brands: [{ id: 'b', name: 'Shop', timezone: 'Asia/Dhaka', languages: ['bn'], voice_notes: '' }],
    accounts: [{ id: 'a', name: 'Page', platform: 'facebook', status: 'active', is_test: false, token_expires_at: null,
      schedule_slots: [{ id: 's', weekday: 2, local_time: '13:00:00', active: true }, { id: 't', weekday: 0, local_time: '20:10:00', active: true }] }],
  }
  open('/settings')
  const day = await screen.findByRole('combobox', { name: 'Day' }) as HTMLSelectElement
  expect(day.value).toBe('all')
  await userEvent.clear(screen.getByLabelText('Time'))
  await userEvent.type(screen.getByLabelText('Time'), '13:00')
  await userEvent.click(screen.getByRole('button', { name: 'Add time' }))
  await waitFor(() => expect(state.calls).toContainEqual(['insert', 'schedule_slots',
    [0, 1, 3, 4, 5, 6].map(weekday => ({ account_id: 'a', weekday, local_time: '13:00' }))]))
})

it('copies the posting times of one account to others, and removes the times they had', async () => {
  const slot = (id: string, weekday: number, local_time: string, active = true) => ({ id, weekday, local_time, active })
  const account = (id: string, name: string, brand: string, schedule_slots: unknown[]) => ({ id, name, platform: 'facebook', status: 'active',
    is_test: false, token_expires_at: null, brands: { id: brand, name: brand }, schedule_slots })
  state.rows = {
    brands: [{ id: 'Shop', name: 'Shop', timezone: 'Asia/Dhaka', languages: ['bn'], voice_notes: '' }],
    accounts: [
      account('a', 'Page', 'Shop', [slot('1', 1, '09:00:00'), slot('2', 2, '12:00:00'), slot('3', 3, '15:00:00', false)]),
      account('b', 'Clinic', 'Health', [slot('4', 1, '09:00:00', false), slot('5', 6, '20:40:00')]),
    ],
  }
  open('/settings')
  await userEvent.click(within(await screen.findByRole('region', { name: 'Page' })).getByRole('button', { name: 'Copy to other accounts' }))
  const box = within(await screen.findByRole('alertdialog', { name: 'Copy the schedule of Page' }))
  expect(box.getByText(/its 2 posting times a week/)).toBeTruthy()
  expect((box.getByRole('button', { name: 'Copy' }) as HTMLButtonElement).disabled).toBe(true)
  await userEvent.click(within(await box.findByRole('group', { name: 'Health' })).getByRole('checkbox', { name: /Clinic.*1 time now/ }))
  await userEvent.click(box.getByRole('button', { name: 'Copy to 1 account' }))
  expect(await screen.findByText('Schedule copied')).toBeTruthy()
  expect(state.calls).toEqual([
    ['insert', 'schedule_slots', [{ account_id: 'b', weekday: 2, local_time: '12:00:00' }]],
    ['update', 'schedule_slots', ['4']], ['delete', 'schedule_slots', ['5']],
  ])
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
  await screen.findByText('Nothing to approve or answer.')
  expect(screen.queryByText(/free limit|backup/)).toBeNull()
  cleanup()
  state.usage = null // the figures cannot be read
  open()
  expect(await screen.findByText('Nothing to approve or answer.')).toBeTruthy()
})

it('keeps restored posts out of bulk approval', async () => {
  const note = 'Restored from a backup made on 24 Dec 2026.'
  state.rows.post_targets = [waiting('1', null), waiting('2', null), { ...waiting('3', null), last_error: note }]
  open('/approvals')
  await userEvent.click(await screen.findByLabelText('Select all that are ready'))
  expect(screen.getByText(note)).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Approve 2 selected' })).toBeTruthy()
})

const BRANDS = [{ id: 'b1', name: 'Shop', timezone: 'Asia/Dhaka', voice_notes: '' }, { id: 'b2', name: 'School', timezone: 'Asia/Dhaka', voice_notes: '' }]
describe('connecting accounts', () => {
  const FOUND = [{ id: 'f1', platform: 'facebook', name: 'My Page', brand_id: null }, { id: 'f2', platform: 'instagram', name: '@my.shop', brand_id: 'b2' }]

  it('sends the owner to the platform, and says why when that is not possible', async () => {
    state.rows.brands = BRANDS
    state.connect = { url: 'https://www.facebook.com/x' }
    open('/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Connect Facebook and Instagram' }))
    expect(state.calls).toContainEqual(['connect', { action: 'start', provider: 'meta', redirect: `${window.location.origin}/connect` }])
    expect(state.calls).toContainEqual(['go', 'https://www.facebook.com/x'])
    state.connect = new Error('Not set up yet: add LINKEDIN_CLIENT_ID')
    await userEvent.click(screen.getByRole('button', { name: 'Connect LinkedIn' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/LINKEDIN_CLIENT_ID/)
    await userEvent.click(screen.getByRole('button', { name: 'Connect YouTube' }))
    expect(state.calls.at(-1)).toEqual(['connect', { action: 'start', provider: 'youtube', redirect: `${window.location.origin}/connect` }])
    expect(screen.getByRole('link', { name: 'YouTube Terms of Service' }).getAttribute('href')).toBe('https://www.youtube.com/t/terms')
  })

  it('uses the answer once, and connects only what gets a brand', async () => {
    state.rows.brands = BRANDS
    state.found = FOUND
    state.connect = { found: 2, missing: ['pages_manage_posts'] }
    open('/connect?code=SECRET&state=s1')
    const page = await screen.findByLabelText(/My Page/) as HTMLSelectElement
    expect(state.calls).toEqual([['connect', { action: 'finish', code: 'SECRET', state: 's1' }]])
    expect(screen.getByText('publish to your Pages')).toBeTruthy()
    expect([page.value, (screen.getByLabelText(/@my\.shop/) as HTMLSelectElement).value]).toEqual(['', 'b2'])
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(state.calls).toContainEqual(['connect_accounts', { p_choices: [{ id: 'f2', brand_id: 'b2' }] }])
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy()
  })

  it.each([
    ['access_denied', /did not allow access/], ['user_cancelled_authorize', /did not allow access/],
    ['unauthorized_scope_error', /missing a product.*Sign In with LinkedIn using OpenID Connect/],
    ['server_error', /stopped the sign-in.*Its reason: server_error$/], ['Call 555 now', /so nothing was connected\.$/],
  ])('says why the platform sent the owner back: %s', async (error, message) => {
    open(`/connect?${new URLSearchParams({ error, error_description: 'Any text', state: 's1' })}`)
    const { textContent } = await screen.findByRole('alert')
    expect(textContent).toMatch(message)
    expect(textContent).not.toMatch(/Any text|555/)
    expect(state.calls).toEqual([])
  })

  it('says so when nothing was found', async () => {
    open('/connect')
    expect(await screen.findByText('No accounts found')).toBeTruthy()
  })
})

const linkedin = (at: string, over = {}) => ({ ...waiting('9', null, 5), status: 'approved', scheduled_at: at, by_hand: true, pressed_at: null,
  accounts: { id: 'l', name: 'Owner', platform: 'linkedin', brands: { id: 'b', name: 'B', timezone: 'Asia/Dhaka' } }, ...over })
it('asks the owner to post on LinkedIn when it is time, and sends exactly what is on screen', async () => {
  state.rows.post_targets = [linkedin('2026-01-01T10:00:00Z')]
  open()
  expect(await screen.findByRole('heading', { name: 'Time to post on LinkedIn' })).toBeTruthy()
  expect(screen.queryByText(/^Late/)).toBeNull()
  await userEvent.click(screen.getAllByRole('button', { name: 'Post now' })[0])
  expect(state.calls).toEqual([['post_now', { p_target: '9', p_revision: 5 }]])
  cleanup()
  state.rows.post_targets = [linkedin('2099-01-01T10:00:00Z')]
  open()
  await screen.findByText('Nothing to approve or answer.')
  expect(screen.queryByRole('heading', { name: 'Time to post on LinkedIn' })).toBeNull()
})

it('counts LinkedIn characters and says that the owner has to press', async () => {
  state.rows.brands = BRANDS.slice(0, 1)
  state.rows.accounts = [{ id: 'l', name: 'Owner', platform: 'linkedin', status: 'active', is_test: false }]
  open('/compose')
  expect(await screen.findByText('0 of 3,000 characters')).toBeTruthy()
  expect(screen.getByText(/LinkedIn does not allow automatic posting/)).toBeTruthy()
})

it('shows the first line as the title on YouTube, and counts it', async () => {
  state.rows.brands = BRANDS.slice(0, 1)
  state.rows.accounts = [{ id: 'y', name: 'Channel', platform: 'youtube', status: 'active', is_test: false }]
  open('/compose')
  const version = within(await screen.findByRole('region', { name: 'Channel' }))
  expect(version.getByText(/first line of the text is the title on YouTube/)).toBeTruthy()
  await userEvent.type(screen.getByRole('textbox', { name: 'Text' }), 'ঈদ অফার{enter}{enter}Free delivery')
  expect(version.getByText('Title: 7 of 100 characters')).toBeTruthy()
  expect(screen.getByText('ঈদ অফার').tagName).toBe('P')
  expect(screen.getByText('Free delivery').tagName).toBe('P')
})

it('keeps different photos for one account apart from the shared ones', async () => {
  const photo = (id: string) => ({ id, storage_path: `b/${id}.jpg`, mime_type: 'image/jpeg', alt_text: '', removed_at: null })
  const show = (...ids: string[]) => ids.map((id, position) => ({ position, alt_text: `About ${id}`, media: photo(id) })).reverse()
  const version = (account_id: string, ...ids: string[]) =>
    ({ account_id, final_text: 'Hello', scheduled_at: '2099-01-01T10:00:00Z', status: 'pending_approval', last_error: null, version_media: show(...ids) })
  state.rows.accounts = [{ id: 'f', name: 'Page', platform: 'facebook', status: 'active', is_test: false }, { id: 'i', name: 'Shop', platform: 'instagram', status: 'active', is_test: false }]
  state.rows.posts = { title: '', base_text: 'Hello', link_url: null, brands: { id: 'b', name: 'B', timezone: 'Asia/Dhaka' },
    post_targets: [version('f', 'one', 'two'), version('i', 'one', 'two')] } as never
  open('/compose/p')
  const shop = within(await screen.findByRole('region', { name: 'Shop' }))
  const own = shop.getByRole('checkbox', { name: 'Use different photos for this account' })
  expect(own.getAttribute('aria-checked')).toBe('false') // the same list for both
  await userEvent.click(own)
  await userEvent.click(shop.getByRole('button', { name: 'Move item 2 for Shop earlier' }))
  const describe = shop.getByRole('textbox', { name: 'Description of photo 1 for Shop' })
  await userEvent.clear(describe)
  await userEvent.type(describe, 'A red box')
  await userEvent.click(within(screen.getByRole('region', { name: 'Post' })).getByRole('button', { name: 'Remove item 1' }))
  await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }))
  const [[fn, { p }]] = state.calls as [[string, { p: { action: string; targets: { account_id: string; media: unknown }[] } }]]
  expect([fn, p.action]).toEqual(['save_post', 'submit'])
  expect(p.targets.map(t => [t.account_id, t.media])).toEqual([
    ['f', [{ media_id: 'two', alt_text: 'About two' }]],
    ['i', [{ media_id: 'two', alt_text: 'A red box' }, { media_id: 'one', alt_text: 'About one' }]]])
})

it('deletes a person\'s data only after a long press in a box that asks', async () => {
  state.rows.brands = BRANDS.slice(0, 1)
  state.rows.comments = [comment('new')]
  open('/comments')
  await userEvent.click(await screen.findByRole('button', { name: 'More' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete this person\'s data' }))
  const button = within(await screen.findByRole('alertdialog')).getByRole('button', { name: /Hold to delete/ })
  await userEvent.click(button) // a plain press is not enough
  await new Promise(r => setTimeout(r, 300))
  expect(state.calls).toEqual([])
  await userEvent.pointer({ keys: '[MouseLeft>]', target: button })
  await waitFor(() => expect(state.calls).toEqual([['forget_person', { p_comment: 'c1' }]]), { timeout: 3000 })
})

it('goes on with the next comment when one is answered', async () => {
  state.rows.brands = BRANDS.slice(0, 1)
  const second = { ...comment('new') as object, id: 'c2', author_name: 'Second person', text: 'Another question' }
  state.rows.comments = [comment('new'), second]
  open('/comments')
  const answer = await screen.findByRole('button', { name: 'No reply needed' })
  expect(screen.queryByRole('article', { name: /^Second person/ })).toBeNull()
  state.rows.comments = [second]
  await userEvent.click(answer)
  expect(state.calls).toEqual([['set_comment_status', { p_comment: 'c1', p_status: 'ignored', p_reason: null }]])
  expect(await screen.findByRole('article', { name: /^Second person/ })).toBeTruthy()
})

it('links to the public policies before signing in', async () => {
  state.session = null
  open()
  await screen.findByLabelText('Password')
  expect(screen.getAllByRole('link').map(a => a.getAttribute('href'))).toEqual(['/privacy', '/terms', '/data-deletion'])
})

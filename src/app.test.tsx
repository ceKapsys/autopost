import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string } }, owner: true, paused: false, fail: '' as string,
  updates: [] as unknown[],
}))

vi.mock('./lib/supabase', async () => {
  const query = (table: string) => {
    let change: Record<string, unknown> | undefined
    const result = () => {
      if (state.fail === table) return { data: null, count: null, error: { message: 'Boom' } }
      if (change) { state.updates.push(change); Object.assign(state, change) }
      return { data: table === 'app_settings' ? { paused: state.paused } : [], count: 0, error: null }
    }
    const q: any = new Proxy({}, {
      get: (_t, k) => {
        if (k === 'then') return (ok: any, no: any) => Promise.resolve(result()).then(ok, no)
        return (arg: any) => { if (k === 'update') change = arg; return q }
      },
    })
    return q
  }
  return {
    configured: true,
    run: async (p: any) => { const { data, error } = await p; if (error) throw new Error(error.message); return data },
    supabase: {
      from: query,
      rpc: async () => ({ data: state.owner, error: null }),
      auth: {
        getSession: async () => ({ data: { session: state.session } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        signInWithPassword: async () => ({ error: { code: 'invalid_credentials', message: 'x' } }),
        signOut: vi.fn(),
      },
    },
  }
})

import { App } from './App'
const open = (path = '/') => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)

beforeEach(() => Object.assign(state, { session: { user: { id: 'u' } }, owner: true, paused: false, fail: '', updates: [] }))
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
  expect(await screen.findByText('No posts waiting')).toBeTruthy()
  cleanup()
  state.fail = 'post_targets'
  open()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy())
})

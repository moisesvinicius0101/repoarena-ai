import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import SignIn from '../src/SignIn'
import { findingsOf, runAudit, sendVote } from '../src/audit'
import { loadHistory, writeHistory } from '../src/history'
import { makeSamples } from '../src/samples'

const provider = vi.hoisted(() => ({
  popup: vi.fn(),
  logout: vi.fn(),
  stop: vi.fn(),
  notify: (_user: unknown) => {},
}))
vi.mock('firebase/app', () => ({ initializeApp: vi.fn() }))
vi.mock('firebase/auth', () => ({
  getAuth: () => ({}),
  GoogleAuthProvider: class {},
  onAuthStateChanged: (_auth: unknown, listener: (value: unknown) => void) => {
    provider.notify = listener
    listener(null)
    return provider.stop
  },
  signInWithPopup: provider.popup,
  signOut: provider.logout,
}))

const url = 'https://github.com/octocat/example-api'
beforeEach(() => {
  vi.stubEnv('VITE_AUTH_ENABLED', 'true')
  for (const field of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'APP_ID'])
    vi.stubEnv('VITE_FIREBASE_' + field, 'demo-test')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it('shows sign-in, renders the authenticated workspace, and signs out', async () => {
  const view = render(<SignIn />)
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }))
  await waitFor(() => expect(provider.popup).toHaveBeenCalledOnce())
  act(() => provider.notify({ uid: 'a', displayName: 'Test user' }))
  expect(screen.getByRole('textbox')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'My workspace' }))
  expect(screen.getByText('Test user')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await waitFor(() => expect(provider.logout).toHaveBeenCalledOnce())
  act(() => provider.notify(null))
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
  view.unmount()
  expect(provider.stop).toHaveBeenCalled()
})

it('does not show a signed-in workspace when config is missing', () => {
  vi.stubEnv('VITE_FIREBASE_APP_ID', '')
  render(<SignIn />)
  expect(screen.getByRole('alert')).toHaveTextContent('configuration')
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('allows retry after a blocked popup and hides provider details', async () => {
  provider.popup.mockRejectedValueOnce({ code: 'auth/popup-blocked', message: 'private' })
  render(<SignIn />)
  fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Allow pop-ups')
  expect(screen.getByRole('alert')).not.toHaveTextContent('private')
  expect(screen.getByRole('button')).toBeEnabled()
})

it('uses a fresh ID token on each endpoint without modifying the payload', async () => {
  const data = makeSamples()[0].data
  const f = findingsOf(data)[0]
  const getIdToken = vi.fn().mockResolvedValueOnce('first').mockResolvedValueOnce('second')
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(
      Response.json({
        status: 'recorded',
        finding_id: f.finding_id,
        signal: 'reward',
      }),
    )
  vi.stubGlobal('fetch', fetch)
  await runAudit(url, new AbortController().signal, { getIdToken })
  await sendVote(data, f, 1, 'Clear fix', { getIdToken })
  expect(getIdToken).toHaveBeenCalledTimes(2)
  expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer first')
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer second')
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ repo_url: url })
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    audit_id: data.audit_id,
    agent: f.agent,
    finding_id: f.finding_id,
    vote: 1,
    comment: 'Clear fix',
  })
})

it('never falls back to anonymous requests after a token failure', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const data = makeSamples()[0].data
  const getIdToken = vi.fn().mockRejectedValue(new Error('private'))
  await expect(runAudit(url, new AbortController().signal)).rejects.toThrow('Sign in again')
  await expect(sendVote(data, findingsOf(data)[0], 1, undefined, { getIdToken })).rejects.toThrow(
    'Sign in again',
  )
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps the no-login demo free of Authorization headers', async () => {
  vi.stubEnv('VITE_AUTH_ENABLED', 'false')
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(makeSamples()[0].data))
  vi.stubGlobal('fetch', fetch)
  await runAudit(url, new AbortController().signal)
  expect(fetch.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/json' })
})

it('isolates saved reports by UID and preserves demo history', () => {
  const [a, b] = makeSamples()
  writeHistory([a], 'alice')
  writeHistory([b])
  expect(loadHistory('alice')[0].data.audit_id).toBe(a.data.audit_id)
  expect(loadHistory('bob')).toEqual([])
  expect(loadHistory()[0].data.audit_id).toBe(b.data.audit_id)
  writeHistory([], 'alice')
  expect(loadHistory('alice')).toEqual([])
  expect(loadHistory()).toHaveLength(1)
})

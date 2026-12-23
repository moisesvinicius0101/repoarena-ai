import { useEffect, useState } from 'react'
import type { Agent, Finding } from './audit'
import { voteKey } from './audit'
import type { WorkspacePanel } from './Workspace'

export type Popup = 'switch' | 'alerts' | 'clear'
export type Page = Exclude<WorkspacePanel, Popup> | Agent | 'dashboard' | 'audit' | 'finding'
const pages: Page[] = [
  'dashboard',
  'history',
  'saved',
  'findings',
  'audit',
  'security',
  'architect',
  'recruiter',
  'files',
  'feedback',
  'finding',
  'settings',
  'help',
]

// Hash routes also work when the standalone preview is opened from disk.
function readRoute() {
  const [name, search] = window.location.hash.slice(2).split('?')
  const params = new URLSearchParams(search)
  const page = pages.find((p) => p === name) ?? 'dashboard'
  return { page, id: params.get('audit'), demo: params.get('demo') === '1', finding: params.get('item') }
}

export function useNavigation() {
  const [route, setRoute] = useState(readRoute)
  useEffect(() => {
    const restore = () => setRoute(readRoute())
    window.addEventListener('hashchange', restore)
    window.addEventListener('popstate', restore)
    return () => {
      window.removeEventListener('hashchange', restore)
      window.removeEventListener('popstate', restore)
    }
  }, [])
  function navigate(page: Page, id: string | undefined, demo: boolean, item?: Finding, replace = false) {
    const params = new URLSearchParams()
    if (id) params.set('audit', id)
    if (demo) params.set('demo', '1')
    if (item) params.set('item', voteKey(item))
    const hash = '#/' + page + (params.size ? '?' + params : '')
    if (replace || hash === location.hash) {
      window.history.replaceState(window.history.state, '', hash)
    } else {
      window.history.pushState({ arenaFrom: route.page }, '', hash)
    }
    setRoute(readRoute())
    window.scrollTo({ top: 0 })
  }
  function back(fallback: () => void) {
    if (window.history.state?.arenaFrom) window.history.back()
    else fallback()
  }
  return { route, navigate, back }
}

// Preserve the user's table search, filters and sorting when returning from a detail page.
export function useTableState<T extends object>(key: string, initial: T) {
  const [prefs, setPrefs] = useState<T>(() => window.history.state?.[key] ?? initial)
  const update = (values: Partial<T>) => {
    const next = { ...prefs, ...values }
    window.history.replaceState({ ...window.history.state, [key]: next }, '')
    setPrefs(next)
  }
  return [prefs, update] as const
}

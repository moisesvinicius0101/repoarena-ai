import { entrySchema, type Entry } from './audit'

const historyKey = (uid?: string) => (uid ? 'repoarena.history.v1.' + uid : 'repoarena.history.v1')
export function loadHistory(uid?: string): Entry[] {
  const key = historyKey(uid)
  try {
    const values: unknown = JSON.parse(localStorage.getItem(key) || '[]')
    if (!Array.isArray(values)) return []
    return values.flatMap((item) => {
      const valid = entrySchema.safeParse(item)
      return valid.success ? [valid.data] : []
    })
  } catch {
    return []
  }
}

export function writeHistory(items: Entry[], uid?: string) {
  const key = historyKey(uid)
  try {
    if (items.length) localStorage.setItem(key, JSON.stringify(items))
    else localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

export function addReport(entries: Entry[], entry: Entry) {
  const other = entries.filter((e) => e.data.audit_id !== entry.data.audit_id)
  return [entry, ...other]
}

export function ago(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return minutes + ' min ago'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' hr ago'
  if (minutes < 2880) return 'Yesterday'
  return new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  History as HistoryIcon,
  ScanSearch,
  LayoutDashboard,
  Info,
  Search,
  Settings,
  ThumbsDown,
  ThumbsUp,
  X,
  type LucideIcon,
} from 'lucide-react'
import { MarkGithubIcon } from '@primer/octicons-react'
import { type Entry, scoreOf } from './audit'
import { Gauge } from './Charts'
import { ago } from './history'

export type WorkspacePanel =
  | 'history'
  | 'findings'
  | 'saved'
  | 'settings'
  | 'help'
  | 'alerts'
  | 'files'
  | 'feedback'
  | 'switch'
  | 'clear'
export const titles = {
  history: 'Audit history',
  findings: 'All findings',
  saved: 'Saved audits',
  settings: 'Workspace settings',
  help: 'How RepoArena works',
  alerts: 'Notifications',
  files: 'Files analyzed',
  feedback: 'Your feedback',
  switch: 'Select repository',
  clear: 'Clear local history?',
}
const links: [WorkspacePanel, LucideIcon][] = [
  ['history', HistoryIcon],
  ['findings', ScanSearch],
  ['saved', Bookmark],
  ['settings', Settings],
]

export function Sidebar({
  open,
  home,
  active,
}: {
  open: (page: WorkspacePanel) => void
  home: () => void
  active?: string
}) {
  return (
    <nav className="rail" aria-label="Workspace">
      <div className="rail-items">
        <button
          onClick={home}
          className="icon"
          aria-label="Dashboard"
          title="Dashboard"
          aria-current={!active ? 'page' : undefined}
        >
          <LayoutDashboard />
        </button>
        {links.map(([name, Icon]) => (
          <button
            key={name}
            className="icon"
            onClick={() => open(name)}
            aria-label={titles[name]}
            title={titles[name]}
            aria-current={name === active ? 'page' : undefined}
          >
            <Icon />
          </button>
        ))}
      </div>
      <button onClick={() => open('help')} className="icon help" aria-label="Help" title="Help">
        <CircleHelp />
      </button>
    </nav>
  )
}

export function Modal({
  title,
  back,
  onClose,
  children,
  subtitle,
}: {
  title: string
  back?: () => void
  onClose: () => void
  children: ReactNode
  subtitle?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="modal-title"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="modal-body">
        <div className="modal-header">
          {back && (
            <button className="icon" aria-label="Back" onClick={back}>
              <ArrowLeft size={20} />
            </button>
          )}
          <div>
            <h2 id="modal-title">{title}</h2>
            {subtitle && <small>{subtitle}</small>}
          </div>
          <button className="icon close" aria-label="Close" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <div className="modal-content">{children}</div>
      </div>
    </dialog>
  )
}

export function RepoIcon({ repo }: { repo: string }) {
  const seed = [...repo].reduce((sum, c) => sum + c.charCodeAt(0), 0)
  const designs = [
    <g fill="none" stroke="currentColor" strokeWidth="2.2" transform="rotate(-41 16 16)">
      <circle cx="16" cy="16" r="10" fill="currentColor" fillOpacity=".15" />
      <circle cx="27" cy="12" r="2.8" fill="currentColor" stroke="none" />
      <ellipse cx="16" cy="16" rx="15" ry="5" />
    </g>,
    <path
      d="M16 1Q17 14 31 16Q18 18 16 31Q14 18 1 16Q14 14 16 1ZM6 2Q6 6 10 6Q6 6 6 10Q6 6 2 6Q6 6 6 2Z"
      fill="currentColor"
    />,
    <g fill="currentColor">
      <path d="M2 4H30L25 11H7Z" />
      <path opacity=".75" d="M7 13H25L20 20H12Z" />
      <path opacity=".55" d="M12 22H20L16 29Z" />
    </g>,
    <g fill="currentColor">
      {Array.from({ length: 8 }, (_, i) => (
        <ellipse
          key={i}
          cx="16"
          cy="9"
          rx="3.3"
          ry="7.4"
          opacity={0.55 + i * 0.06}
          transform={'rotate(' + i * 45 + ' 16 16)'}
        />
      ))}
    </g>,
  ]
  const idx = ['orbit-api', 'nova-ui', 'forma-web', 'lumen-core'].indexOf(repo.split('/').pop()!)
  const design = idx < 0 ? seed % designs.length : idx
  return (
    <span className={'repo-symbol symbol-' + design}>
      <svg viewBox="0 0 32 32" aria-hidden="true">
        {designs[design]}
      </svg>
    </span>
  )
}

type HistoryProps = { entries: Entry[]; select: (e: Entry) => void }
function Recent({ entry, select, full }: { entry: Entry; select: HistoryProps['select']; full?: boolean }) {
  const { repository } = entry.data
  const score = scoreOf(entry)
  const date = new Date(entry.time).toLocaleString()
  return (
    <button className="recent" onClick={() => select(entry)} title={repository + ' · ' + date}>
      <RepoIcon repo={repository} />
      <span className="row-text">
        <strong>{full ? repository : repository.split('/').at(-1)}</strong>
        <small>{full ? date : ago(entry.time)}</small>
      </span>
      <span className={'mini-score ' + (score >= 80 ? 'good' : score >= 60 ? 'fair' : 'poor')}>{score}</span>
      {full && <ChevronRight size={16} />}
    </button>
  )
}

export function History({ entries, select, toggle }: HistoryProps & { toggle?: (entry: Entry) => void }) {
  const [query, setQuery] = useState('')
  const results = entries.filter((e) => e.data.repository.toLowerCase().includes(query.toLowerCase()))
  return (
    <>
      {entries.length > 0 && (
        <label className="small-search">
          <Search size={17} />
          <input
            placeholder="Find a repository"
            type="search"
            aria-label="Find a repository"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}
      {results.map((entry) => (
        <div className="history-row" key={entry.data.audit_id}>
          <Recent full entry={entry} select={select} />
          {toggle && (
            <button
              className="icon"
              aria-label={entry.saved ? 'Remove bookmark' : 'Save audit'}
              aria-pressed={entry.saved}
              onClick={() => toggle(entry)}
            >
              <Bookmark size={18} fill={entry.saved ? 'currentColor' : 'none'} />
            </button>
          )}
        </div>
      ))}
      {!results.length && (
        <p className="empty">
          {query
            ? 'No repositories match your search.'
            : 'No audits here yet. Use the bookmark next to a repository to save an audit.'}
        </p>
      )}
    </>
  )
}

type SummaryProps = HistoryProps & {
  open: (name: WorkspacePanel | 'recruiter') => void
  entry: Entry
  toggle: (e: Entry) => void
  demo: boolean
}
export function Summary({ open, demo, entry, entries, select, toggle }: SummaryProps) {
  const { data, saved } = entry
  const votes = Object.values(entry.votes)
  return (
    <aside className="summary" aria-label="Audit summary">
      <section className="repository">
        <div className="flex-between">
          <h2>Repository</h2>
          {demo && (
            <button onClick={() => open('help')} className="demo" title="Preview with sample data">
              Demo data
            </button>
          )}
          <button
            className="icon bookmark"
            aria-pressed={saved}
            aria-label={saved ? 'Remove bookmark' : 'Save audit'}
            title={saved ? 'Remove bookmark' : 'Save audit'}
            onClick={() => toggle(entry)}
          >
            <Bookmark fill={saved ? 'currentColor' : 'none'} size={18} />
          </button>
        </div>
        <button className="repo-select" onClick={() => open('switch')} title={data.repository}>
          <MarkGithubIcon size={23} />
          <strong>{data.repository}</strong>
          <ChevronDown size={17} />
        </button>
      </section>
      <section className="score-card">
        <div className="flex-between">
          <h2>Overall score</h2>
          <button className="icon" aria-label="About your score" onClick={() => open('recruiter')}>
            <Info size={17} />
          </button>
        </div>
        <button className="score-main" onClick={() => open('recruiter')}>
          <Gauge key={entry.data.audit_id} score={scoreOf(entry)} />
          <span className="score-caption">Portfolio readiness</span>
        </button>
        {data.repo_url ? (
          <button className="file-link" onClick={() => open('feedback')}>
            {data.reward_signals_applied} signals applied <ArrowUpRight size={14} />
          </button>
        ) : (
          <button className="file-link" onClick={() => open('files')}>
            {data.files_analyzed.length} {data.files_analyzed.length === 1 ? 'file' : 'files'} analyzed{' '}
            <ArrowUpRight size={14} />
          </button>
        )}
      </section>
      <section className="past">
        <div className="flex-between">
          <h2>Audit history</h2>
          <button className="subtle-link" onClick={() => open('history')}>
            View all <ChevronRight size={14} />
          </button>
        </div>
        <div className="recent-list">
          {entries.slice(0, 4).map((item) => (
            <Recent key={item.data.audit_id} entry={item} select={select} />
          ))}
        </div>
      </section>
      <section className="rewards">
        <div className="flex-between">
          <h2>Your feedback</h2>
          <button className="icon" onClick={() => open('feedback')} aria-label="View feedback">
            <ArrowUpRight size={17} />
          </button>
        </div>
        <div className="reward-data">
          {([1, -1] as const).map((vote) => {
            const Icon = vote > 0 ? ThumbsUp : ThumbsDown
            return (
              <button
                key={vote}
                className={vote > 0 ? 'positive' : 'negative'}
                onClick={() => open('feedback')}
              >
                <Icon size={15} />
                {votes.filter((v) => v === vote).length} {vote === 1 ? 'useful' : 'flagged'}
              </button>
            )
          })}
        </div>
      </section>
    </aside>
  )
}

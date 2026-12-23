import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  ChevronRight,
  FileCode2,
  Gauge,
  GitFork,
  History,
  ListFilter,
  Search,
  ShieldAlert,
  X,
  type LucideIcon,
} from 'lucide-react'
import { type Entry, type Finding, findingsOf, scoreOf, voteKey, rank } from './audit'
import { AgentIcon, agentNames, types, Severity, Votes, type Feedback, location } from './Reports'
import { RepoIcon } from './Workspace'
import { useTableState } from './navigation'

export function auditDate(time: number) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(time)
}

function SearchField({
  name,
  query,
  onChange,
}: {
  name: string
  query: string
  onChange: (text: string) => void
}) {
  return (
    <div className="small-search table-search">
      <Search size={17} aria-hidden />
      <input
        type="search"
        aria-label={name}
        placeholder={name}
        value={query}
        onChange={(event) => onChange(event.target.value)}
      />
      {query && (
        <button aria-label="Clear search" onClick={() => onChange('')}>
          <X size={15} />
        </button>
      )}
    </div>
  )
}

function Column<K extends string>({
  id,
  label,
  sort,
  desc,
  onSort,
  className,
}: {
  id: K
  label: string
  sort: K
  desc: boolean
  onSort: (key: K) => void
  className?: string
}) {
  const Icon = sort !== id ? ArrowUpDown : desc ? ArrowDown : ArrowUp
  return (
    <th
      className={className}
      scope="col"
      aria-sort={sort === id ? (desc ? 'descending' : 'ascending') : undefined}
    >
      <button onClick={() => onSort(id)}>
        {label}
        <Icon size={13} aria-hidden />
      </button>
    </th>
  )
}

export function BookmarkButton({ entry, toggle }: { entry: Entry; toggle: (entry: Entry) => void }) {
  const label = entry.saved ? 'Remove bookmark' : 'Save audit'
  return (
    <button
      className="icon table-bookmark"
      title={label}
      aria-label={label}
      aria-pressed={entry.saved}
      onClick={(event) => {
        event.stopPropagation()
        toggle(entry)
      }}
    >
      <Bookmark size={17} fill={entry.saved ? 'currentColor' : 'none'} />
    </button>
  )
}

function Metric({
  label,
  value,
  icon: Icon,
  tint,
}: {
  label: string
  value: string | number
  icon: LucideIcon
  tint: string
}) {
  return (
    <div className={'metric ' + tint}>
      <span>
        <Icon size={21} />
      </span>
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
      </div>
    </div>
  )
}

const auditColumns = {
  repository: { label: 'Repository', get: (e: Entry) => e.data.repository.toLowerCase() },
  date: { label: 'Audited', get: (e: Entry) => e.time },
  files: { label: 'Files', get: (e: Entry) => (e.data.repo_url ? -1 : e.data.files_analyzed.length) },
  security: { label: 'Security', get: (e: Entry) => e.data.security.findings.length },
  architect: { label: 'Architecture', get: (e: Entry) => e.data.architecture.findings.length },
  score: { label: 'Score', get: scoreOf },
}
type AuditColumn = keyof typeof auditColumns
function compare(a: string | number, b: string | number) {
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b))
}

export function AuditTable({
  entries,
  saved,
  open,
  toggle,
}: {
  entries: Entry[]
  saved: boolean
  open: (e: Entry) => void
  toggle: (e: Entry) => void
}) {
  const [{ query, sort, desc }, update] = useTableState('audits', {
    query: '',
    sort: 'date' as AuditColumn,
    desc: true,
  })
  const term = query.trim().toLowerCase()
  const rows = entries.filter(
    (e) => e.data.repository.toLowerCase().includes(term) || e.data.audit_id.toLowerCase().includes(term),
  )
  const { get } = auditColumns[sort]
  rows.sort((a, b) => (desc ? -1 : 1) * compare(get(a), get(b)))
  const total = entries.length
  const repos = new Set(entries.map((e) => e.data.repository.toLowerCase())).size
  const score = total ? Math.round(entries.reduce((sum, e) => sum + scoreOf(e), 0) / total) : '—'
  const findings = entries.reduce((sum, e) => sum + findingsOf(e.data).length, 0)
  const label = saved ? 'Bookmarked audits' : 'All audits'
  return (
    <>
      <section className="metrics" aria-label="History totals">
        <Metric
          label={saved ? 'Saved audits' : 'Total audits'}
          value={total}
          icon={saved ? Bookmark : History}
          tint="lilac"
        />
        <Metric label="Repositories" value={repos} icon={GitFork} tint="aqua" />
        <Metric label="Average score" value={score} icon={Gauge} tint="peach" />
        <Metric label="Total findings" value={findings} icon={ShieldAlert} tint="rose" />
      </section>
      <section className="table-surface panel">
        <div className="table-toolbar">
          <h2>
            {label}
            <span className="count">{rows.length}</span>
          </h2>
          <SearchField name="Search audits" query={query} onChange={(query) => update({ query })} />
        </div>
        <div className="table-scroll">
          <table className="audit-table" aria-label={label}>
            <thead>
              <tr>
                {(Object.keys(auditColumns) as AuditColumn[])
                  .filter((id) => id !== 'score')
                  .map((id) => (
                    <Column
                      key={id}
                      className={'col-' + id}
                      id={id}
                      label={auditColumns[id].label}
                      sort={sort}
                      desc={desc}
                      onSort={(key) =>
                        update({ sort: key, desc: sort === key ? !desc : key !== 'repository' })
                      }
                    />
                  ))}
                <th className="col-total" scope="col">
                  Findings
                </th>
                <Column
                  className="col-score"
                  id="score"
                  label="Score"
                  sort={sort}
                  desc={desc}
                  onSort={() => update({ sort: 'score', desc: sort === 'score' ? !desc : true })}
                />
                <th className="col-actions" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const { data } = e
                const score = scoreOf(e)
                const date = auditDate(e.time)
                return (
                  <tr key={data.audit_id} onClick={() => open(e)}>
                    <td className="col-repository">
                      <button
                        className="row-link"
                        title={data.repository + ' · ' + date}
                        aria-label={'Open ' + data.repository + ' · ' + date}
                        onClick={(event) => {
                          event.stopPropagation()
                          open(e)
                        }}
                      >
                        <RepoIcon repo={data.repository} />
                        <span>{data.repository}</span>
                      </button>
                    </td>
                    <td className="col-date">
                      <time dateTime={new Date(e.time).toISOString()} title={date}>
                        {date}
                      </time>
                    </td>
                    <td className="col-files">{data.repo_url ? '—' : data.files_analyzed.length}</td>
                    <td className="col-security">
                      <span className="agent-number rose">{data.security.findings.length}</span>
                    </td>
                    <td className="col-architect">
                      <span className="agent-number lilac">{data.architecture.findings.length}</span>
                    </td>
                    <td className="col-total">{findingsOf(data).length}</td>
                    <td className="col-score">
                      <span
                        className={'mini-score ' + (score >= 80 ? 'good' : score >= 60 ? 'fair' : 'poor')}
                      >
                        {score}
                      </span>
                    </td>
                    <td className="col-actions">
                      <div>
                        <BookmarkButton entry={e} toggle={toggle} />
                        <ChevronRight size={17} aria-hidden />
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <p className="empty">
            {query
              ? 'No audits match your search.'
              : saved
                ? 'Save an audit with the bookmark beside its repository.'
                : 'No audits yet.'}
          </p>
        )}
      </section>
    </>
  )
}

const findingColumns = {
  title: { label: 'Finding', get: (f: Finding) => f.title.toLowerCase() },
  file: { label: 'Location', get: (f: Finding) => location(f) },
  severity: { label: 'Severity', get: (f: Finding) => rank(f.severity) },
  confidence: {
    label: 'Confidence',
    get: (f: Finding) => ['high', 'medium', 'low'].indexOf(f.confidence ?? ''),
  },
}
type FindingColumn = keyof typeof findingColumns
export function FindingsTable({
  items,
  entry,
  feedback,
  show,
  label = 'All findings',
}: {
  items: Finding[]
  entry: Entry
  feedback: Feedback
  show: (item: Finding) => void
  label?: string
}) {
  const [{ query, filter, sort, desc }, update] = useTableState('findings', {
    query: '',
    filter: 'all',
    sort: 'severity' as FindingColumn,
    desc: false,
  })
  const term = query.trim().toLowerCase()
  const rows = items.filter(
    (f) =>
      (filter === 'all' || f.severity === filter) &&
      [
        f.title,
        location(f),
        agentNames[f.agent],
        f.cwe,
        f.evidence,
        f.evidence_classification,
        f.finding_type && types[f.finding_type],
        f.recommendation,
        f.confidence,
      ]
        .join(' ')
        .toLowerCase()
        .includes(term),
  )
  const { get } = findingColumns[sort]
  rows.sort((a, b) => (desc ? -1 : 1) * compare(get(a), get(b)))
  return (
    <section className="table-surface panel">
      <div className="table-toolbar">
        <h2>
          {label}
          <span className="count">{rows.length}</span>
        </h2>
        <SearchField name="Search findings" query={query} onChange={(query) => update({ query })} />
        <label className="severity-filter">
          <ListFilter size={16} aria-hidden />
          <select
            aria-label="Severity"
            value={filter}
            onChange={(event) => update({ filter: event.target.value })}
          >
            <option value="all">All severities</option>
            {[...new Set(items.map((f) => f.severity))].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="table-scroll">
        <table className="findings-table" aria-label={label}>
          <thead>
            <tr>
              {(Object.keys(findingColumns) as FindingColumn[]).map((id) => (
                <Column
                  key={id}
                  className={'col-' + id}
                  id={id}
                  label={findingColumns[id].label}
                  sort={sort}
                  desc={desc}
                  onSort={(key) => update({ sort: key, desc: sort === key ? !desc : false })}
                />
              ))}
              <th className="col-votes" scope="col">
                Feedback
              </th>
              <th className="col-arrow" aria-label="Details" />
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => {
              const id = voteKey(f)
              return (
                <tr key={id} onClick={() => show(f)}>
                  <td className="col-title">
                    <button
                      className="row-link"
                      title={f.title}
                      aria-label={f.title + ' · ' + agentNames[f.agent]}
                      onClick={(event) => {
                        event.stopPropagation()
                        show(f)
                      }}
                    >
                      <AgentIcon agent={f.agent} />
                      <span>{f.title}</span>
                    </button>
                    {feedback.errors[id] && (
                      <p role="alert" className="error">
                        {feedback.errors[id]}
                      </p>
                    )}
                  </td>
                  <td className="col-file" title={location(f)}>
                    <span>
                      <FileCode2 size={15} />
                      {location(f)}
                    </span>
                  </td>
                  <td className="col-severity">
                    <Severity value={f.severity} />
                  </td>
                  <td className="col-confidence">{f.confidence ?? '—'}</td>
                  <td className="col-votes" onClick={(event) => event.stopPropagation()}>
                    <Votes f={f} entry={entry} feedback={feedback} />
                  </td>
                  <td className="col-arrow">
                    <ChevronRight size={17} aria-hidden />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="empty">No findings to show.</p>}
    </section>
  )
}

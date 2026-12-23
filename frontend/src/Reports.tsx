import { useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleCheckBig,
  Copy,
  Crosshair,
  ThumbsDown,
  ThumbsUp,
  LoaderCircle,
  FileCode2,
  Search,
} from 'lucide-react'
import {
  type Agent,
  type Audit,
  type Criterion,
  type Entry,
  type FeedbackTarget,
  type Finding,
  type Vote,
  findingsOf,
  quantity,
  rank,
  recruiterReport,
  voteKey,
} from './audit'

export const agentNames = {
  security: 'Security Red Team',
  architect: 'Senior Architect',
  recruiter: 'Tech Recruiter',
}
export const types = { actual_problem: 'Design issue', improvement_opportunity: 'Improvement opportunity' }
const classifications = {
  verified: 'Reported as verified',
  documented: 'Documented only',
  unverified: 'Unverified',
  contradicted: 'Contradicted by evidence',
}
export function AgentIcon({ agent }: { agent: Agent }) {
  return (
    <span className={'agent-icon ' + agent} aria-hidden="true">
      <svg viewBox="0 0 36 36" width="30" height="30" fill="none">
        {agent === 'security' ? (
          <>
            <path fill="#60204c" d="M18 2 32 7v9q0 12-14 18Q4 28 4 16V7Z" />
            <path fill="#b33779" d="M18 2 4 7v9q0 12 14 18Z" />
            <path fill="#f27bb4" d="M18 5.8 7.3 9.7v6Q7.3 25 18 30Z" />
            <path
              stroke="#fff6fd"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              d="m11.5 17.2 4.8 4.8 8.6-9.4"
            />
          </>
        ) : agent === 'architect' ? (
          <>
            <path fill="#2c2368" d="m2 24 16-8 16 8-16 9Z" />
            <path fill="#7161de" d="m2 17 16-8 16 8-16 9Z" />
            <path stroke="#d4d2ff" strokeWidth="2" d="m2 18 16 9 16-9" />
            <path fill="#382a8b" d="m2 10.5 16-8 16 8-16 9Z" />
            <path fill="#9186ff" d="m18 2.5 16 8-16 9Z" />
            <path stroke="#e8e7ff" strokeWidth="2" d="m2 11.5 16 9 16-9" />
          </>
        ) : (
          <>
            <rect x="8" y="4" width="16" height="13" rx="4" stroke="#78361f" strokeWidth="3" />
            <rect x="2.5" y="10" width="29" height="21" rx="4" fill="#723321" />
            <path d="M2.5 14a4 4 0 0 1 4-4h21a4 4 0 0 1 4 4v4l-15 4-14-4Z" fill="#dc7843" />
            <rect x="14" y="17" width="5" height="7" rx="1.6" fill="#fff1ca" />
            <path
              d="M28 1Q29 8 36 9 29 10 28 17 27 10 20 9 27 8 28 1"
              fill="#fff1cc"
              stroke="#ad5124"
              strokeWidth="1.3"
            />
          </>
        )}
      </svg>
    </span>
  )
}

export function AgentCards({ entry, open }: { entry: Entry; open: (a: Agent) => void }) {
  const { security, architecture, recruiter } = entry.data
  const fixes = security.findings.filter((f) => f.patch || f.recommendation).length
  const urgent = security.findings.filter((f) => rank(f.severity) <= 1).length
  const issues = architecture.findings.filter((f) => f.finding_type === 'actual_problem').length
  const improvements = architecture.findings.filter(
    (f) => f.finding_type === 'improvement_opportunity',
  ).length
  const affected = quantity(
    new Set(architecture.findings.map((f) => f.file).filter(Boolean)).size,
    'affected file',
  )
  const cards: Record<Agent, string[]> = {
    security:
      security.score !== undefined
        ? [
            'Score ' + security.score + '/100',
            security.risk_level + ' risk',
            quantity(security.findings.filter((f) => f.attack_scenario).length, 'attack scenario'),
          ]
        : [
            quantity(urgent, 'high-risk finding'),
            quantity(security.findings.filter((f) => f.attack_scenario).length, 'attack scenario'),
            fixes + (fixes === 1 ? ' suggested fix' : ' suggested fixes'),
          ],
    architect:
      architecture.score !== undefined
        ? [
            'Score ' + architecture.score + '/100',
            quantity(architecture.findings.length, 'finding'),
            architecture.summary,
          ]
        : issues + improvements === architecture.findings.length
          ? [quantity(issues, 'design issue'), quantity(improvements, 'improvement'), affected]
          : [
              quantity(architecture.findings.length, 'finding'),
              affected,
              quantity(architecture.findings.filter((f) => f.recommendation).length, 'recommendation'),
            ],
    recruiter: [
      recruiter.project_maturity ?? 'Maturity unavailable',
      recruiter.findings
        ? quantity(recruiter.findings.length, 'observation')
        : quantity(recruiter.strengths.length, 'strength'),
      quantity(recruiter.next_steps.length, 'next step'),
    ],
  }

  return (
    <section className="agents" aria-label="Agent reviews">
      {(Object.keys(cards) as Agent[]).map((agent) => (
        <button
          className={'agent panel card-' + agent}
          key={agent}
          aria-label={[agentNames[agent], ...cards[agent]].join(', ')}
          onClick={() => open(agent)}
        >
          <span className="agent-head">
            <AgentIcon agent={agent} />
            <strong>{agentNames[agent]}</strong>
            <ArrowUpRight size={17} className="open-arrow" />
          </span>
          {cards[agent].map((line) => (
            <span className="stat" key={line}>
              <CircleCheckBig size={15} />
              {line}
            </span>
          ))}
        </button>
      ))}
    </section>
  )
}

export type Feedback = {
  vote: (f: FeedbackTarget, vote: Vote, comment?: string) => void
  pending: string[]
  errors: Record<string, string>
  demo: boolean
}
type RowProps = { entry: Entry; feedback: Feedback }
function Comment({
  value,
  change,
  disabled,
}: {
  value: string
  change: (s: string) => void
  disabled: boolean
}) {
  return (
    <label className="feedback-comment">
      Comment (optional)
      <textarea
        maxLength={500}
        value={value}
        onChange={(e) => change(e.target.value)}
        disabled={disabled}
        placeholder="Add context for your vote"
      />
    </label>
  )
}
export function Votes({ entry, f, feedback, comment }: RowProps & { f: FeedbackTarget; comment?: string }) {
  const key = voteKey(f)
  const value = entry.votes[key]
  const report = f === recruiterReport
  return (
    <div className="votes" role="group" aria-label={'Feedback on ' + f.title}>
      {feedback.pending.includes(key) ? (
        <LoaderCircle className="spin" size={16} aria-label="Saving vote" />
      ) : (
        ([1, -1] as const).map((vote) => {
          const Icon = vote > 0 ? ThumbsUp : ThumbsDown
          const labels = report
            ? ['Useful report (+1)', 'Unhelpful report (-1)']
            : ['Useful fix (+1)', 'False positive (-1)']
          const name = labels[vote > 0 ? 0 : 1] + (feedback.demo ? ' · Demo only' : '')
          return (
            <button
              key={vote}
              aria-label={name}
              title={name}
              aria-pressed={vote === value}
              disabled={!!value}
              className={vote > 0 ? 'positive' : 'negative'}
              onClick={() => feedback.vote(f, vote, comment)}
            >
              <Icon size={17} fill={value === vote ? 'currentColor' : 'none'} />
            </button>
          )
        })
      )}
    </div>
  )
}

export function Severity({ value }: { value: string }) {
  return <span className={'severity severity-' + rank(value)}>{value}</span>
}

export function location(f: Finding) {
  return f.file ? f.file + (f.line ? ':' + f.line : '') : agentNames[f.agent]
}

type ListProps = RowProps & { items: Finding[]; show: (finding: Finding) => void }
export function FindingList({ entry, feedback, items, show }: ListProps) {
  if (!items.length) return <p className="empty">No findings to show.</p>
  return (
    <div className="findings">
      {items.map((f) => {
        const key = voteKey(f)
        return (
          <div className="finding-wrap" key={key}>
            <div className="finding panel">
              <button className="finding-select" onClick={() => show(f)}>
                <AgentIcon agent={f.agent} />
                <span className="row-text">
                  <strong>{f.title}</strong>
                  <small>
                    {f.finding_type && types[f.finding_type] + ' · '}
                    {location(f)}
                  </small>
                </span>
                <Severity value={f.severity} />
              </button>
              <Votes entry={entry} f={f} feedback={feedback} />
              <button className="icon go" aria-label={'View ' + f.title} onClick={() => show(f)}>
                <ChevronRight size={18} />
              </button>
            </div>
            {feedback.errors[key] && (
              <p role="alert" className="error">
                {feedback.errors[key]}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Patch({ code }: { code: string }) {
  const [copy, setCopy] = useState('Copy')
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopy('Copied')
    } catch {
      setCopy('Select code to copy')
    }
    setTimeout(() => setCopy('Copy'), 2500)
  }
  return (
    <>
      <div className="flex-between">
        <h3>Suggested patch</h3>
        <button className="inline" onClick={handleCopy}>
          {copy === 'Copied' ? <Check size={14} /> : <Copy size={14} />}
          {copy}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </>
  )
}

export function FindingDetail({ entry, feedback, f }: RowProps & { f: Finding }) {
  const key = voteKey(f)
  const [comment, setComment] = useState('')
  return (
    <div className="detail">
      <div className="flex-between">
        <span className="meta">
          <FileCode2 size={16} />
          {location(f)}
        </span>
        <Severity value={f.severity} />
      </div>
      {(f.finding_type || f.confidence || f.cwe || f.evidence_classification) && (
        <div className="finding-meta">
          {f.finding_type && <span>{types[f.finding_type]}</span>}
          {f.confidence && <span>{f.confidence} confidence</span>}
          {f.cwe && <span>{f.cwe}</span>}
          {f.evidence_classification && <span>{classifications[f.evidence_classification]}</span>}
        </div>
      )}
      {f.description && <p>{f.description}</p>}
      {f.evidence && (
        <>
          <h3>Repository evidence</h3>
          <p className="evidence">{f.evidence}</p>
        </>
      )}
      {f.attack_scenario && (
        <>
          <h3>
            <Crosshair size={17} />
            Attack scenario
          </h3>
          <p>{f.attack_scenario}</p>
        </>
      )}
      {f.recommendation && (
        <>
          <h3>Recommendation</h3>
          <p>{f.recommendation}</p>
        </>
      )}
      {f.patch && <Patch code={f.patch} />}
      {f.evidence && (
        <p className="review-caution">
          Evidence labels come from the audit API. Check the cited source before applying a fix.
        </p>
      )}
      {!entry.data.repo_url && !entry.votes[key] && (
        <Comment value={comment} change={setComment} disabled={feedback.pending.includes(key)} />
      )}
      <div className="vote-box flex-between">
        <div>
          <strong>
            {entry.votes[key]
              ? entry.votes[key] > 0
                ? 'Useful fix · +1'
                : 'False positive · −1'
              : 'Was this finding useful?'}
          </strong>
          <small>
            {feedback.demo
              ? 'Demo feedback stays in this session.'
              : entry.votes[key]
                ? 'Feedback recorded.'
                : 'Vote once per finding.'}
          </small>
        </div>
        <Votes f={f} entry={entry} feedback={feedback} comment={comment} />
      </div>
      {feedback.errors[key] && (
        <p role="alert" className="error">
          {feedback.errors[key]}
        </p>
      )}
    </div>
  )
}

const criterionNames: Record<Criterion['criterion'], string> = {
  architecture_organization: 'Architecture & organization',
  maintainability: 'Maintainability',
  security_practices: 'Security practices',
  testing_reliability: 'Testing & reliability',
  documentation: 'Documentation',
}
function ScoreBreakdown({ rows }: { rows: Criterion[] }) {
  return (
    <>
      <h3>Score breakdown</h3>
      <div className="rubric">
        {rows.map((row) => (
          <details key={row.criterion}>
            <summary>
              <ChevronRight size={16} aria-hidden="true" />
              <span>
                {criterionNames[row.criterion]} <small>{row.weight_percent}% weight</small>
              </span>
              <span className="meter" aria-hidden="true">
                <i style={{ width: row.score + '%' }} />
              </span>
              <strong>
                {row.score}
                <span>/100</span>
              </strong>
            </summary>
            <p>
              {row.evidence_classification && <b>{classifications[row.evidence_classification]} · </b>}
              {row.rationale}
            </p>
          </details>
        ))}
      </div>
    </>
  )
}

const fileGroups = {
  files_analyzed: 'Analyzed',
  files_discovered: 'Discovered',
  files_excluded: 'Excluded',
  files_truncated: 'Truncated',
  files_not_available: 'Unavailable',
}
type FileGroup = keyof typeof fileGroups
export function FileCoverage({ data }: { data: Audit }) {
  const [group, setGroup] = useState<FileGroup>('files_analyzed')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(100)
  const { coverage } = data
  const files = group === 'files_analyzed' ? data.files_analyzed : (coverage?.[group] ?? [])
  const term = query.trim().toLowerCase()
  const visible = term ? files.filter((file) => file.toLowerCase().includes(term)) : files
  return (
    <>
      {coverage && (
        <>
          <p className="note">
            The review covers the analyzed files. Truncated files were read only in part. Other files may
            contain evidence the review missed.
          </p>
          <div className="coverage-groups">
            {(Object.keys(fileGroups) as FileGroup[]).map((key) => (
              <button
                key={key}
                aria-pressed={group === key}
                onClick={() => {
                  setGroup(key)
                  setLimit(100)
                  setQuery('')
                }}
              >
                {fileGroups[key]} (
                {key === 'files_analyzed' ? data.files_analyzed.length : coverage[key].length})
              </button>
            ))}
          </div>
        </>
      )}
      {(coverage || files.length > 20) && (
        <label className="small-search file-search">
          <Search size={17} />
          <input
            type="search"
            aria-label="Search files"
            placeholder="Search files"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setLimit(100)
            }}
          />
        </label>
      )}
      {visible.length ? (
        <ul className="files">
          {visible.slice(0, limit).map((file, i) => (
            <li key={i}>{file}</li>
          ))}
        </ul>
      ) : (
        <p>{term ? 'No matching files.' : 'No files were listed.'}</p>
      )}
      {visible.length > limit && (
        <button className="action" onClick={() => setLimit(limit + 100)}>
          Show more files
        </button>
      )}
    </>
  )
}

export function AgentReport({ agent, ...props }: RowProps & { agent: Agent; show: (f: Finding) => void }) {
  const { data } = props.entry
  const items = findingsOf(data).filter((f) => f.agent === agent)
  const rec = data.recruiter
  const reportKey = voteKey(recruiterReport)
  const rating = props.entry.votes[reportKey]
  const [comment, setComment] = useState('')
  const report = agent === 'architect' ? data.architecture : data.security
  return (
    <>
      {agent === 'recruiter' ? (
        <div className="recruit-layout">
          <section className="panel prose">
            <div className="highlights">
              <AgentIcon agent="recruiter" />
              <b>{rec.portfolio_readiness_score}/100</b>
              <span>
                Portfolio readiness
                {rec.project_maturity && <small>Project maturity · {rec.project_maturity}</small>}
              </span>
            </div>
            {rec.score_explanation && <p>{rec.score_explanation}</p>}
            {rec.rubric && <ScoreBreakdown rows={rec.rubric} />}
          </section>
          <section className="panel prose priorities">
            {rec.strengths.length > 0 && (
              <>
                <h3>Strengths</h3>
                <ul>
                  {rec.strengths.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </>
            )}
            <h3>Next steps</h3>
            {rec.next_steps.length ? (
              <ol>
                {rec.next_steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            ) : (
              <p>No next steps listed.</p>
            )}
            {!!rec.limitations?.length && (
              <>
                <h3>Review limitations</h3>
                <ul>
                  {rec.limitations.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </>
            )}
            {!data.repo_url && (
              <>
                {!rating && (
                  <Comment
                    value={comment}
                    change={setComment}
                    disabled={props.feedback.pending.includes(reportKey)}
                  />
                )}
                <div className="vote-box flex-between">
                  <div>
                    <strong>
                      {rating
                        ? rating > 0
                          ? 'Useful report · +1'
                          : 'Unhelpful report · −1'
                        : 'Was this report useful?'}
                    </strong>
                    <small>
                      {props.feedback.demo
                        ? 'Demo feedback stays in this session.'
                        : rating
                          ? 'Feedback recorded.'
                          : 'Rate the full portfolio review.'}
                    </small>
                  </div>
                  <Votes
                    entry={props.entry}
                    f={recruiterReport}
                    feedback={props.feedback}
                    comment={comment}
                  />
                </div>
                {props.feedback.errors[reportKey] && (
                  <p role="alert" className="error">
                    {props.feedback.errors[reportKey]}
                  </p>
                )}
              </>
            )}
          </section>
        </div>
      ) : (
        <section className={'agent-summary panel ' + agent + '-intro'}>
          <AgentIcon agent={agent} />
          <div>
            <h3>{agentNames[agent]}</h3>
            <p>{report.summary}</p>
          </div>
          <div className="intro-stat">
            <strong>
              {report.score != null
                ? report.score + '/100'
                : agent === 'security'
                  ? items.filter((f) => f.patch || f.recommendation).length
                  : items.filter((f) => f.recommendation).length}
            </strong>
            <small>
              {report.score != null
                ? 'Agent score'
                : agent === 'security'
                  ? 'Suggested fixes'
                  : 'Recommendations'}
            </small>
          </div>
        </section>
      )}
    </>
  )
}

import type { User } from 'firebase/auth'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Bell,
  ChevronDown,
  ChevronRight,
  Download,
  LoaderCircle,
  ScanLine,
  X,
} from 'lucide-react'
import { MarkGithubIcon } from '@primer/octicons-react'
import {
  type Agent,
  type Entry,
  type FeedbackTarget,
  type Finding,
  type Vote,
  findingsOf,
  recruiterReport,
  runAudit,
  sendVote,
  voteKey,
} from './audit'
import { addReport, loadHistory, writeHistory } from './history'
import { makeSamples } from './samples'
import {
  AgentCards,
  AgentReport,
  agentNames,
  FileCoverage,
  FindingDetail,
  FindingList,
  AgentIcon,
} from './Reports'
import { TrendChart } from './Charts'
import { History, Modal, Sidebar, Summary, RepoIcon, titles, type WorkspacePanel } from './Workspace'

import { AuditTable, FindingsTable, BookmarkButton, auditDate } from './Tables'
import { useNavigation, type Page, type Popup } from './navigation'

const pageTitles = {
  ...titles,
  ...agentNames,
  dashboard: 'Audit Dashboard',
  audit: 'Audit report',
  finding: 'Finding details',
}
const reportTabs: [Page, string][] = [
  ['audit', 'Overview'],
  ['security', 'Security'],
  ['architect', 'Architecture'],
  ['recruiter', 'Recruiter'],
  ['files', 'Files'],
  ['feedback', 'Feedback'],
]
const message = (err: unknown) =>
  err instanceof Error ? err.message : 'Something went wrong. Please try again.'

function download(entry: Entry) {
  const file = new Blob([JSON.stringify(entry.data, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = entry.data.repository.replace(/[^a-z\d-]/gi, '-') + '-audit.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function App({ user, logout }: { user?: User; logout?: () => Promise<void> }) {
  const [history, setHistory] = useState(() => loadHistory(user?.uid))
  const [samples, setSamples] = useState(makeSamples)
  const { route, navigate, back } = useNavigation()
  const demo = route.demo || !history.length
  const { page } = route
  const [popup, setPopup] = useState<Popup>()
  const [url, setUrl] = useState('')
  const [request, setRequest] = useState<AbortController>()
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')
  const [storageWarning, setStorageWarning] = useState(false)
  const [pending, setPending] = useState<string[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [unread, setUnread] = useState(true)
  const input = useRef<HTMLInputElement>(null)
  const entries = demo ? samples : history
  const entry = entries.find((e) => e.data.audit_id === route.id) ?? entries[0]
  const items = findingsOf(entry.data)
  const id = entry.data.audit_id
  const finding =
    page === 'finding' && id === route.id ? items.find((f) => voteKey(f) === route.finding) : undefined
  const isList = page === 'history' || page === 'saved'
  const agent = page === 'security' || page === 'architect' || page === 'recruiter' ? page : undefined
  const inReport = !!agent || ['findings', 'audit', 'files', 'feedback', 'finding'].includes(page)
  const missing = inReport && ((route.id && route.id !== id) || (page === 'finding' && !finding))
  const heading = page === 'files' && entry.data.coverage ? 'Repository coverage' : pageTitles[page]
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = heading + ' · RepoArena AI'
    setPopup(undefined)
    if (location.hash) titleRef.current?.focus({ preventScroll: true })
  }, [heading, route])
  const targets: FeedbackTarget[] = entry.data.repo_url ? items : [...items, recruiterReport]
  const ratedItems = items.filter((f) => entry.votes[voteKey(f)])
  const rating = entry.votes[voteKey(recruiterReport)]
  const unique = (f: FeedbackTarget) => JSON.stringify([demo, id, voteKey(f)])
  const close = () => setPopup(undefined)
  function go(next: Page, target = entry, item?: Finding, replace = false) {
    close()
    navigate(next, target.data.audit_id, demo, item, replace)
  }
  const setPage = (name: WorkspacePanel | Agent) => {
    if (name === 'switch' || name === 'alerts' || name === 'clear') setPopup(name)
    else go(name)
  }
  const home = () => go('dashboard')
  const select = (item: Entry) => go('dashboard', item)
  const show = (item: Finding) => go('finding', entry, item, page === 'finding')
  const switchMode = () => navigate('dashboard', undefined, !demo)
  const previous = useRef(history)
  useEffect(() => {
    if (previous.current === history) return
    previous.current = history
    setStorageWarning(!writeHistory(history, user?.uid))
  }, [history, user?.uid])
  useEffect(() => () => request?.abort(), [request])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 2800)
    return () => window.clearTimeout(timer)
  }, [notice])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (request) return
    setFailure('')
    const controller = new AbortController()
    try {
      setRequest(controller)
      const item = await runAudit(url, controller.signal, user)
      if (controller.signal.aborted) return
      setHistory((old) => addReport(old, item))
      setUrl('')
      setUnread(true)
      navigate('dashboard', item.data.audit_id, false)
      setNotice('Audit complete · ' + item.data.repository)
    } catch (err) {
      if (!controller.signal.aborted) setFailure(message(err))
    } finally {
      setRequest((active) => (active === controller ? undefined : active))
    }
  }

  function editEntry(item: Entry, change: (old: Entry) => Entry) {
    const update = demo ? setSamples : setHistory
    update((list) => list.map((e) => (e.data.audit_id === item.data.audit_id ? change(e) : e)))
  }
  function toggle(item: Entry) {
    editEntry(item, (e) => ({ ...e, saved: !e.saved }))
    setNotice(
      item.saved ? 'Bookmark removed' : demo ? 'Saved for this demo session' : 'Audit saved in this browser',
    )
  }
  async function vote(f: FeedbackTarget, value: Vote, comment?: string) {
    const key = voteKey(f)
    const token = unique(f)
    if (entry.votes[key] || pending.includes(token)) return
    setPending((old) => [...old, token])
    setErrors((old) => ({ ...old, [token]: '' }))
    try {
      if (!demo) await sendVote(entry.data, f, value, comment, user)
      editEntry(entry, (e) => ({ ...e, votes: { ...e.votes, [key]: value } }))
      setNotice(demo ? 'Demo vote recorded locally' : 'Feedback recorded')
    } catch (err) {
      setErrors((old) => ({ ...old, [token]: message(err) }))
    } finally {
      setPending((old) => old.filter((k) => k !== token))
    }
  }
  const feedback = {
    demo,
    vote,
    pending: targets.filter((f) => pending.includes(unique(f))).map(voteKey),
    errors: Object.fromEntries(targets.map((f) => [voteKey(f), errors[unique(f)]])),
  }
  const report = { entry, feedback, show }
  const saved = entries.filter((e) => e.saved)
  const repos = entries.filter(
    (e, i) => entries.findIndex((v) => v.data.repository === e.data.repository) === i,
  )
  const openFromHeader = (name: WorkspacePanel) => {
    setPage(name)
    if (name === 'alerts') setUnread(false)
  }
  const hasMode = !!history.length
  return (
    <div className={'app' + (page === 'dashboard' ? '' : ' on-page')}>
      <header>
        <button className="brand" aria-label="RepoArena AI home" onClick={home}>
          <img src="/arena.svg" alt="" />
          <span>
            RepoArena<span> AI</span>
          </span>
        </button>
        <h1 ref={titleRef} tabIndex={-1}>
          {heading}
        </h1>
        <form onSubmit={submit} aria-label="Run repository audit" noValidate>
          <label className="url">
            <MarkGithubIcon size={21} />
            <input
              ref={input}
              aria-label="GitHub repository URL"
              placeholder="GitHub repository URL"
              autoComplete="off"
              type="url"
              value={url}
              disabled={!!request}
              onChange={(e) => {
                setUrl(e.target.value)
                setFailure('')
              }}
            />
            {url && !request && (
              <button
                type="button"
                aria-label="Clear URL"
                onClick={() => {
                  setUrl('')
                  setFailure('')
                  input.current?.focus()
                }}
              >
                <X size={15} />
              </button>
            )}
          </label>
          <button className="audit-button" type="submit" disabled={!!request}>
            {request ? (
              <>
                <LoaderCircle className="spin" size={17} />
                Auditing…
              </>
            ) : (
              <>
                Audit Repo <ArrowUpRight size={18} />
              </>
            )}
          </button>
        </form>
        <div className="user-tools">
          <button
            className={'icon bell' + (unread ? ' unread' : '')}
            aria-label="Notifications"
            onClick={() => openFromHeader('alerts')}
          >
            <Bell size={21} />
          </button>
          <button className="account" aria-label="My workspace" onClick={() => openFromHeader('settings')}>
            {user ? (
              <span className="account-initial">
                {user.displayName?.trim().charAt(0).toUpperCase() || 'G'}
              </span>
            ) : (
              <img src="/avatar.svg" alt="" />
            )}
            <ChevronDown size={16} />
          </button>
        </div>
      </header>
      <Sidebar home={home} active={page === 'dashboard' ? undefined : page} open={setPage} />
      {(failure || request || storageWarning) && (
        <div className="banners">
          {failure && (
            <div className="banner error" role="alert">
              {failure}
              <button className="icon" aria-label="Dismiss error" onClick={() => setFailure('')}>
                <X size={18} />
              </button>
            </div>
          )}
          {request && (
            <div className="banner" role="status">
              <ScanLine size={20} />
              Waiting for the report. If the AI service is busy, the server may retry for several minutes.
              <button
                onClick={() => {
                  request.abort()
                  setRequest(undefined)
                }}
              >
                Cancel
              </button>
            </div>
          )}
          {storageWarning && (
            <div className="banner" role="alert">
              Local storage is unavailable or full. Changes may be lost on refresh.
            </div>
          )}
        </div>
      )}
      {page === 'dashboard' ? (
        <>
          <main>
            <AgentCards entry={entry} open={setPage} />
            <TrendChart current={entry} history={entries} demo={demo} />
            <section className="latest">
              <div className="flex-between">
                <h2>Top findings</h2>
                <button className="subtle-link" onClick={() => setPage('findings')}>
                  View all ({items.length}) <ChevronRight size={15} />
                </button>
              </div>
              <FindingList {...report} items={items.slice(0, 3)} />
            </section>
          </main>
          <Summary
            entry={entry}
            demo={demo}
            entries={entries}
            open={setPage}
            select={(e) => go('audit', e)}
            toggle={toggle}
          />
        </>
      ) : (
        <main
          className="workspace-page"
          key={page + id + (finding ? voteKey(finding) : '')}
          aria-label={heading}
        >
          <div className="page-bar">
            <button
              className="back-link"
              aria-label="Back"
              onClick={() => back(() => go(finding ? 'audit' : 'dashboard', entry, undefined, true))}
            >
              <ArrowLeft size={17} />
              Back
            </button>
            <span className="divider" />
            <button onClick={home} className="crumb" aria-label="Return to dashboard">
              Dashboard
            </button>
            <ChevronRight size={14} />
            <span className="crumb-active">{heading}</span>
            {demo && <span className="demo">Demo data</span>}
          </div>
          {missing ? (
            <section className="panel prose">
              <h2>This report is unavailable</h2>
              <p>
                It may have been removed from this browser. Open your audit history to select another report.
              </p>
              <button className="action" onClick={() => go('history')}>
                Open audit history
              </button>
            </section>
          ) : (
            <>
              {isList && (
                <AuditTable
                  entries={page === 'saved' ? saved : entries}
                  saved={page === 'saved'}
                  open={(e) => go('audit', e)}
                  toggle={toggle}
                />
              )}
              {inReport && (
                <>
                  <section className="report-head panel">
                    <div className="report-top">
                      <RepoIcon repo={entry.data.repository} />
                      <div className="report-title">
                        <h2>{entry.data.repository}</h2>
                        <small>
                          {auditDate(entry.time)}
                          {entry.data.repo_url
                            ? ''
                            : ' · ' +
                              entry.data.files_analyzed.length +
                              (entry.data.files_analyzed.length === 1 ? ' file analyzed' : ' files analyzed')}
                        </small>
                      </div>
                      <button
                        className="readiness"
                        onClick={() => go('recruiter', entry, undefined, page !== 'finding')}
                      >
                        <strong>
                          {entry.data.recruiter.portfolio_readiness_score}
                          <span>/100</span>
                        </strong>
                        <small>Readiness</small>
                      </button>
                      <div className="report-tools">
                        <BookmarkButton entry={entry} toggle={toggle} />
                        <button
                          className="icon"
                          title="Download report"
                          aria-label="Download report"
                          onClick={() => download(entry)}
                        >
                          <Download size={17} />
                        </button>
                        <button className="subtle-link" onClick={home}>
                          View dashboard <ArrowUpRight size={15} />
                        </button>
                      </div>
                    </div>
                    <nav className="report-tabs" aria-label="Report sections">
                      {reportTabs
                        .filter(([tab]) => tab !== 'files' || !entry.data.repo_url)
                        .map(([tab, label]) => (
                          <button
                            key={tab}
                            aria-current={
                              (finding ? finding.agent : page === 'findings' ? 'audit' : page) === tab
                                ? 'page'
                                : undefined
                            }
                            onClick={() => go(tab, entry, undefined, page !== 'finding')}
                          >
                            {label}
                            {(tab === 'security' || tab === 'architect') && (
                              <span>{items.filter((f) => f.agent === tab).length}</span>
                            )}
                          </button>
                        ))}
                    </nav>
                  </section>
                  {finding ? (
                    <div className="fix-layout">
                      <article className="panel prose fix-article">
                        <div className="fix-title">
                          <AgentIcon agent={finding.agent} />
                          <div>
                            <small>{agentNames[finding.agent]}</small>
                            <h2>{finding.title}</h2>
                          </div>
                        </div>
                        <FindingDetail {...report} f={finding} />
                      </article>
                      <aside className="panel related">
                        <h3>
                          Audit findings <span className="count">{items.length}</span>
                        </h3>
                        {items.map((f) => (
                          <button
                            key={voteKey(f)}
                            onClick={() => show(f)}
                            aria-current={voteKey(finding) === voteKey(f) ? 'page' : undefined}
                          >
                            <AgentIcon agent={f.agent} />
                            <span>
                              {f.title}
                              <small>{f.severity}</small>
                            </span>
                            <ChevronRight size={15} />
                          </button>
                        ))}
                      </aside>
                    </div>
                  ) : (
                    <>
                      {agent && <AgentReport {...report} agent={agent} />}
                      {(page === 'audit' || page === 'findings' || agent) &&
                        (agent !== 'recruiter' || items.some((f) => f.agent === 'recruiter')) && (
                          <FindingsTable
                            {...report}
                            items={agent ? items.filter((f) => f.agent === agent) : items}
                            label={agent ? 'Findings' : 'All findings'}
                          />
                        )}
                      {page === 'files' && (
                        <section className="panel prose file-panel">
                          <FileCoverage data={entry.data} />
                        </section>
                      )}
                      {page === 'feedback' && (
                        <>
                          <div className="panel prose">
                            <p>
                              Useful feedback earns +1. False positives and unhelpful reports receive −1.{' '}
                              {demo
                                ? 'Demo votes stay in this session.'
                                : 'Your votes are sent to the feedback API.'}
                            </p>
                            {rating && (
                              <button className="action" onClick={() => setPage('recruiter')}>
                                {recruiterReport.title} · {rating > 0 ? 'Useful (+1)' : 'Unhelpful (−1)'}
                              </button>
                            )}
                          </div>
                          {(ratedItems.length > 0 || !rating) && (
                            <FindingsTable {...report} items={ratedItems} label="Rated findings" />
                          )}
                          <button className="subtle-link" onClick={() => setPage('findings')}>
                            Review all findings <ArrowUpRight size={15} />
                          </button>
                        </>
                      )}
                    </>
                  )}
                </>
              )}
              {(page === 'help' || page === 'settings') && (
                <section className="panel prose utility">
                  {page === 'help' && (
                    <>
                      <h3>Audit a public repository</h3>
                      <p>
                        Paste a GitHub repository URL in the top bar and choose Audit Repo. The dashboard
                        sends the URL to the audit API. The server sends selected public files to its AI
                        provider.
                      </p>
                      <h3>Review the results</h3>
                      <p>
                        Open a finding to review its evidence. Select the file count to see which files the
                        audit covered. The Tech Recruiter explains the project’s maturity and its readiness
                        score out of 100. The chart uses the last audit in each period for the selected
                        repository.
                      </p>
                      <h3>Rate a finding</h3>
                      <p>
                        Give a useful fix a thumbs up or mark a false positive with a thumbs down. You can
                        also rate the full Tech Recruiter report. Review suggested patches before using them.
                      </p>
                      {demo && (
                        <p className="note">
                          The current reports and trends are examples. Demo bookmarks and votes reset on
                          refresh and never reach the API.
                        </p>
                      )}
                      <button
                        className="action"
                        onClick={() => {
                          home()
                          input.current?.focus()
                        }}
                      >
                        Enter repository URL
                      </button>
                    </>
                  )}
                  {page === 'settings' && (
                    <>
                      {user && logout && (
                        <>
                          <h3>Google account</h3>
                          <p className="identity">{user.displayName || 'Signed in with Google'}</p>
                          <button
                            className="action"
                            onClick={() =>
                              logout().catch(() => setFailure('Could not sign out. Please try again.'))
                            }
                          >
                            Sign out
                          </button>
                        </>
                      )}
                      <h3>Local workspace</h3>
                      <p>
                        This browser keeps your audit reports until you clear them or run out of storage.
                        Clearing local history also removes bookmarks and local votes. Feedback on the server
                        stays in place.
                      </p>
                      {demo && (
                        <p className="note">
                          You’re viewing sample data. Demo reports reset when you reload.
                        </p>
                      )}
                      <button className="action" onClick={() => download(entry)}>
                        <Download size={16} />
                        Download current report as JSON
                      </button>
                      {hasMode && (
                        <button className="action" onClick={switchMode}>
                          {demo ? 'Return to my audits' : 'Explore demo data'}
                        </button>
                      )}
                      {hasMode && (
                        <button className="action danger" onClick={() => setPage('clear')}>
                          Clear local history
                        </button>
                      )}
                    </>
                  )}
                </section>
              )}
            </>
          )}
        </main>
      )}
      <div className={'toast' + (notice && !popup ? ' show' : '')} role="status">
        {notice}
      </div>
      {popup && (
        <Modal
          title={titles[popup]}
          key={popup}
          onClose={close}
          subtitle={demo ? 'Demo workspace' : undefined}
        >
          {popup === 'switch' && <History entries={repos} select={select} />}
          {popup === 'alerts' &&
            (demo ? (
              <p>You're exploring a sample report. Enter a public GitHub URL to run your own audit.</p>
            ) : (
              <>
                <p>Recent audits completed in this browser</p>
                <History entries={history.slice(0, 5)} select={(e) => go('audit', e)} />
              </>
            ))}
          {popup === 'clear' && (
            <>
              <p>
                This removes all {history.length} real reports, including bookmarks, from this browser. This
                cannot be undone.
              </p>
              <button className="action" onClick={close}>
                Cancel
              </button>
              <button
                className="action danger"
                onClick={() => {
                  setHistory([])
                  close()
                  navigate('dashboard', undefined, true)
                }}
              >
                Remove all local reports
              </button>
            </>
          )}
        </Modal>
      )}
    </div>
  )
}

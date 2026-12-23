import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/App'
import { makeSamples } from '../src/samples'

const url = 'https://github.com/octocat/example-api'
const serverReport = { ...makeSamples()[0].data, repository: 'octocat/example-api', audit_id: 'aud_123' }
const button = (name: string | RegExp) => screen.getByRole('button', { name })
function submit() {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: url + '.git' } })
  fireEvent.click(button('Audit Repo'))
}

it('keeps the preview local while navigating agent reports and voting', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const user = userEvent.setup()
  render(<App />)
  await user.click(button(/Security Red Team/))
  await user.click(
    within(screen.getByRole('main')).getByRole('button', { name: /^Missing input validation/ }),
  )
  expect(screen.getByText('Attack scenario')).toBeVisible()
  expect(screen.getByText('CWE-20')).toBeVisible()
  expect(screen.getByText('high confidence')).toBeVisible()
  expect(screen.getByText('Reported as verified')).toBeVisible()
  expect(screen.getByText(serverReport.security.findings[0].evidence!)).toBeVisible()
  await user.click(within(screen.getByRole('main')).getByRole('button', { name: /Useful fix/ }))
  await user.click(button('Dashboard'))
  expect(button('1 useful')).toBeVisible()
  await user.click(button('Daily'))
  expect(button('Daily')).toHaveAttribute('aria-pressed', 'true')
  await user.click(button('Save audit'))
  await user.click(button('Saved audits'))
  expect(screen.getByRole('main')).toHaveTextContent('orbit-labs/orbit-api')
  expect(fetch).not.toHaveBeenCalled()
  expect(localStorage.length).toBe(0)
})
it('sends the documented audit and feedback payloads and restores real history after reload', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(serverReport))
    .mockResolvedValueOnce(Response.json({ status: 'recorded', signal: 'penalty', finding_id: 'arc-1' }))
    .mockResolvedValueOnce(Response.json({ status: 'recorded', signal: 'reward', finding_id: 'sec-1' }))
  vi.stubGlobal('fetch', fetch)
  const view = render(<App />)
  submit()
  expect(await screen.findByText('octocat/example-api')).toBeVisible()
  expect(fetch.mock.calls[0][0]).toMatch(/\/audit$/)
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ repo_url: url })
  expect(screen.queryByText('Demo data')).not.toBeInTheDocument()
  for (const [index, label, agent, id, vote] of [
    [1, 'Tight coupling in auth service', 'architect', 'arc-1', -1],
    [2, 'Missing input validation', 'security', 'sec-1', 1],
  ] as const) {
    const group = within(screen.getByRole('group', { name: 'Feedback on ' + label }))
    const action = group.getByRole('button', { name: vote === 1 ? /Useful fix/ : /False positive/ })
    fireEvent.click(action)
    await waitFor(() =>
      expect(
        group.getByRole('button', { name: vote === 1 ? /Useful fix/ : /False positive/ }),
      ).toBeDisabled(),
    )
    expect(fetch.mock.calls[index][0]).toMatch(/\/feedback$/)
    expect(JSON.parse(fetch.mock.calls[index][1].body)).toEqual({
      audit_id: 'aud_123',
      finding_id: id,
      agent,
      vote,
    })
  }
  fireEvent.click(button('Save audit'))
  view.unmount()
  render(<App />)
  expect(screen.getByText('octocat/example-api')).toBeVisible()
  expect(button('Remove bookmark')).toHaveAttribute('aria-pressed', 'true')
  expect(button('1 flagged')).toBeVisible()
  expect(button('1 useful')).toBeVisible()
})
it('displays backend failures, preserves the previous report and allows vote retries', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(serverReport))
    .mockResolvedValueOnce(Response.json({ detail: 'Unavailable' }, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ status: 'recorded', signal: 'reward', finding_id: 'sec-1' }))
    .mockRejectedValueOnce(new TypeError('Connection failed'))
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  submit()
  await screen.findByText('octocat/example-api')
  const group = within(screen.getByRole('group', { name: 'Feedback on Missing input validation' }))
  fireEvent.click(group.getByRole('button', { name: /Useful fix/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Unavailable')
  fireEvent.click(group.getByRole('button', { name: /Useful fix/ }))
  expect(await screen.findByText('1 useful')).toBeVisible()
  submit()
  expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach')
  expect(screen.getByText('octocat/example-api')).toBeVisible()
})
it.each([
  [401, 'Invalid GitHub token.', 'GitHub rejected the server’s credentials'],
  [429, 'Audit request limit reached.', 'Hourly audit limit reached'],
  [
    413,
    'Repository analysis context exceeds the configured input limit.',
    'selected files and repository details',
  ],
  [413, 'Recruiter analysis context exceeds the configured input limit.', 'Tech Recruiter review exceeded'],
  [429, 'AI provider daily rate limit reached.', 'daily quota'],
  [429, 'AI provider rate limit cooldown is active.', 'cooldown to end'],
  [429, 'AI provider rate limit reached.', 'too many requests'],
  [502, 'AI provider request failed.', 'AI service could not complete'],
  [502, 'AI provider is temporarily unavailable.', 'AI service is temporarily unavailable'],
  [502, 'AI provider authentication failed.', 'AI service rejected'],
  [502, 'AI provider error: private diagnostic', 'AI service could not complete'],
  [504, 'AI provider request timed out.', 'AI service timed out'],
  [500, 'AI provider is not configured.', 'The server needs a Groq API key'],
  [504, 'AI provider timed out.', 'AI service timed out'],
  [401, 'Invalid GITHUB_TOKEN in .env file.', 'GitHub rejected the server’s credentials'],
  [500, 'GROQ_API_KEY is not configured.', 'The server needs a Groq API key'],
  [502, 'LLM agent execution failed: private diagnostic details', 'The AI service could not complete'],
] as const)('keeps agent diagnostics out of the dashboard on HTTP %i', async (status, detail, hint) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ detail }, { status })))
  render(<App />)
  submit()
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent(hint)
  expect(alert).not.toHaveTextContent(detail)
  expect(button('Audit Repo')).toBeEnabled()
  expect(screen.getByText('Demo data')).toBeVisible()
})
it('keeps the previous report and URL during a provider cooldown and only retries on request', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(serverReport))
    .mockResolvedValueOnce(
      Response.json({ detail: 'AI provider rate limit cooldown is active.' }, { status: 429 }),
    )
    .mockResolvedValueOnce(
      Response.json({ ...serverReport, audit_id: 'aud_999', repository: 'octocat/second' }),
    )
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  submit()
  await screen.findByText('octocat/example-api')
  const input = screen.getByRole('textbox')
  const nextUrl = 'https://github.com/octocat/second'
  fireEvent.change(input, { target: { value: nextUrl } })
  fireEvent.click(button('Audit Repo'))
  expect(await screen.findByRole('alert')).toHaveTextContent('cooldown')
  expect(screen.getByText('octocat/example-api')).toBeVisible()
  expect(input).toHaveValue(nextUrl)
  expect(fetch).toHaveBeenCalledTimes(2)
  fireEvent.click(button('Audit Repo'))
  await screen.findByText('octocat/second')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(3)
})
it('rates the registered recruiter report without creating a synthetic finding', async () => {
  const user = userEvent.setup()
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(serverReport))
    .mockResolvedValueOnce(
      Response.json({ status: 'recorded', finding_id: 'recruiter_report', signal: 'reward' }),
    )
  vi.stubGlobal('fetch', fetch)
  const view = render(<App />)
  submit()
  await screen.findByText('octocat/example-api')
  expect(button('View all (5)')).toBeEnabled()
  await user.click(button(/Tech Recruiter/))
  await user.click(button('Useful report (+1)'))
  expect(await screen.findByText('Useful report · +1')).toBeVisible()
  expect(button('Unhelpful report (-1)')).toBeDisabled()
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    audit_id: 'aud_123',
    finding_id: 'recruiter_report',
    agent: 'recruiter',
    vote: 1,
  })
  view.unmount()
  render(<App />)
  await user.click(button('Dashboard'))
  await user.click(button('1 useful'))
  expect(screen.queryByText('No findings to show.')).not.toBeInTheDocument()
  await user.click(button(/Tech Recruiter report · Useful/))
  expect(button('Useful report (+1)')).toHaveAttribute('aria-pressed', 'true')
  expect(fetch).toHaveBeenCalledTimes(2)
})
it.each([
  [404, 'Audit not found.', 'no longer has this audit'],
  [422, 'Finding does not belong to this audit.', 'could not match this finding'],
  [429, 'Feedback request limit reached.', 'Hourly feedback limit reached'],
] as const)('keeps rejected report feedback out of saved votes on HTTP %i', async (status, detail, hint) => {
  const user = userEvent.setup()
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(serverReport))
      .mockResolvedValueOnce(Response.json({ detail }, { status })),
  )
  render(<App />)
  submit()
  await screen.findByText('octocat/example-api')
  await user.click(button(/Tech Recruiter/))
  await user.click(button('Unhelpful report (-1)'))
  expect(await screen.findByRole('alert')).toHaveTextContent(hint)
  expect(button('Unhelpful report (-1)')).toBeEnabled()
  await user.click(button('Dashboard'))
  expect(button('0 flagged')).toBeVisible()
})
it('shows the server rubric and limitations after reloading a saved report', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(serverReport)))
  const view = render(<App />)
  submit()
  await screen.findByText('octocat/example-api')
  view.unmount()
  render(<App />)
  await user.click(button(/Tech Recruiter, Developing/))
  const page = within(screen.getByRole('main'))
  expect(page.getByText('Project maturity · Developing')).toBeVisible()
  expect(page.getByText(serverReport.recruiter.score_explanation!)).toBeVisible()
  expect(page.getAllByText(/% weight$/)).toHaveLength(5)
  const row = page.getByText('Architecture & organization')
  expect(row.closest('summary')).toHaveTextContent('25% weight88/100')
  await user.click(row)
  expect(page.getByText(/Routes follow domain boundaries/)).toBeVisible()
  expect(page.getByText(serverReport.recruiter.limitations![0])).toBeVisible()
})
it('keeps old saved reports readable without inventing evidence, maturity or a rubric', async () => {
  const user = userEvent.setup()
  const data = {
    ...serverReport,
    coverage: undefined,
    recruiter: {
      portfolio_readiness_score: 89,
      candidate_level: 'Senior',
      strengths: ['Readable'],
      next_steps: [],
    },
    security: {
      summary: 'Review',
      findings: [{ finding_id: 'old-1', title: 'Legacy item', severity: 'low' }],
    },
    architecture: { summary: 'Clear', findings: [] },
  }
  localStorage.setItem(
    'repoarena.history.v1',
    JSON.stringify([{ time: Date.now(), saved: true, votes: {}, data }]),
  )
  render(<App />)
  expect(button('octocat/example-api')).toBeVisible()
  await user.click(button(/Tech Recruiter/))
  const modal = screen.getByRole('main')
  expect(modal).toHaveTextContent('89/100')
  expect(modal).not.toHaveTextContent(/Senior|Project maturity|Score breakdown/)
  await user.click(button('Dashboard'))
  await user.click(button('View Legacy item'))
  expect(screen.getByRole('article')).not.toHaveTextContent(/evidence|confidence/i)
})
it('separates design issues from improvements and finds items by evidence or CWE', async () => {
  const user = userEvent.setup()
  render(<App />)
  expect(button(/Senior Architect/)).toHaveTextContent('1 design issue1 improvement')
  await user.click(button('All findings'))
  const page = within(screen.getByRole('main'))
  const search = page.getByRole('searchbox')
  await user.type(search, 'cwe-532')
  expect(page.getByText('Sensitive data in request logs')).toBeVisible()
  expect(page.queryByText('Missing input validation')).toBeNull()
  await user.clear(search)
  await user.type(search, 'six response fields')
  await user.click(page.getByRole('button', { name: /^Duplicated response/ }))
  expect(screen.getByText('Improvement opportunity')).toBeVisible()
  expect(screen.getByText('medium confidence')).toBeVisible()
  expect(screen.getByText(serverReport.architecture.findings[1].evidence!)).toBeVisible()
})
it('distinguishes each coverage group and searches the active file list', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(serverReport)))
  render(<App />)
  submit()
  await screen.findByText('octocat/example-api')
  await user.click(button('18 files analyzed'))
  expect(screen.getByRole('main')).toHaveAccessibleName('Repository coverage')
  const page = within(screen.getByRole('main'))
  expect(page.getAllByRole('listitem')).toHaveLength(18)
  await user.click(button('Discovered (20)'))
  await user.type(page.getByRole('searchbox'), 'products')
  expect(page.getAllByRole('listitem')).toHaveLength(2)
  for (const [group, file] of [
    ['Excluded', 'package-lock.json'],
    ['Unavailable', 'docs/deployment.md'],
    ['Truncated', 'tests/app.test.ts'],
  ]) {
    await user.click(button(group + ' (1)'))
    expect(page.getByRole('listitem')).toHaveTextContent(file)
  }
})
it('handles empty reports and an exact zero score', async () => {
  const clear = {
    ...serverReport,
    security: { summary: 'Clear', findings: [] },
    architecture: { summary: 'Clear', findings: [] },
    recruiter: {
      ...serverReport.recruiter,
      portfolio_readiness_score: 0,
      rubric: serverReport.recruiter.rubric!.map((row) => ({ ...row, score: 0 })),
    },
  }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(clear)))
  render(<App />)
  submit()
  expect(await screen.findByText('No findings to show.')).toBeVisible()
  expect(button(/Portfolio readiness 0 out of 100/)).toBeVisible()
  expect(button('View all (0)')).toBeEnabled()
})
it('filters findings by file and severity, opens a patch and copies it', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.click(button('All findings'))
  const page = within(screen.getByRole('main'))
  await user.selectOptions(page.getByRole('combobox'), 'high')
  await user.type(page.getByRole('searchbox'), 'logger')
  expect(page.getByText('No findings to show.')).toBeVisible()
  await user.selectOptions(page.getByRole('combobox'), 'medium')
  await user.click(page.getByRole('button', { name: /^Sensitive data/ }))
  await user.click(button('Copy'))
  expect(await navigator.clipboard.readText()).toBe('logger.info({ requestId, route, status })')
  await user.click(button('Back'))
  await waitFor(() => expect(screen.getByRole('main')).toHaveAccessibleName('All findings'))
  expect(screen.getByRole('searchbox')).toHaveValue('logger')
  expect(screen.getByRole('combobox')).toHaveValue('medium')
})
it('switches repository, updates the score and exposes its agent details', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.click(button('orbit-labs/orbit-api'))
  const picker = within(screen.getByRole('dialog'))
  await user.type(picker.getByRole('searchbox'), 'nova')
  await user.click(picker.getByRole('button', { name: /nova-dev/ }))
  expect(button(/Portfolio readiness 92 out of 100/)).toBeVisible()
  await user.click(button(/Senior Architect/))
  expect(screen.getByRole('main')).toHaveTextContent('Routes are organized')
  await user.click(button('Dashboard'))
  await user.click(button(/Tech Recruiter/))
  expect(screen.getByRole('main')).toHaveTextContent('92/100')
  await user.click(button('Dashboard'))
  await user.click(button('17 files analyzed'))
  expect(screen.getByRole('main')).toHaveTextContent('src/routes/products.ts')
})
it('requires confirmation to clear history and returns to the demo after removal', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(serverReport)))
  const user = userEvent.setup()
  render(<App />)
  submit()
  await screen.findByText('octocat/example-api')
  await user.click(button('Workspace settings'))
  await user.click(button('Clear local history'))
  await user.click(button('Cancel'))
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(button('Dashboard'))
  expect(screen.getByText('octocat/example-api')).toBeVisible()
  await user.click(button('Workspace settings'))
  await user.click(button('Clear local history'))
  await user.click(button('Remove all local reports'))
  expect(screen.getByText('Demo data')).toBeVisible()
  expect(localStorage.getItem('repoarena.history.v1')).toBeNull()
})
it('can cancel a pending audit without accepting a late response', async () => {
  let finish!: (response: Response) => void
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
    ),
  )
  render(<App />)
  submit()
  expect(screen.getByText(/server may retry/)).toBeVisible()
  fireEvent.click(button('Cancel'))
  finish(Response.json(serverReport))
  await waitFor(() => expect(button('Audit Repo')).toBeEnabled())
  expect(screen.getByText('Demo data')).toBeVisible()
})
it('uses full pages and restores history sorting and search after drilling into an audit', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.click(button('Audit history'))
  expect(screen.queryByRole('dialog')).toBeNull()
  const table = screen.getByRole('table', { name: 'All audits' })
  expect(within(table).getAllByRole('row')).toHaveLength(6)
  await user.click(button('Score'))
  expect(within(table).getAllByRole('row')[1]).toHaveTextContent('nova-dev/nova-ui')
  await user.type(screen.getByRole('searchbox'), 'orbit')
  expect(within(table).getAllByRole('row')).toHaveLength(3)
  await user.click(within(table).getAllByRole('row')[2])
  expect(screen.getByRole('main')).toHaveAccessibleName('Audit report')
  expect(screen.getByRole('table', { name: 'All findings' })).toBeVisible()
  expect(screen.getByRole('main')).toHaveTextContent('79/100')
  await user.click(button('Back'))
  await waitFor(() => expect(screen.getByRole('main')).toHaveAccessibleName('Audit history'))
  expect(screen.getByRole('searchbox')).toHaveValue('orbit')
  expect(screen.getByRole('columnheader', { name: 'Score' })).toHaveAttribute('aria-sort', 'descending')
})
it('deep links to a fix with the right audit and submits the optional comment once', async () => {
  const user = userEvent.setup()
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(serverReport))
    .mockResolvedValueOnce(Response.json({ status: 'recorded', finding_id: 'sec-1', signal: 'reward' }))
  vi.stubGlobal('fetch', fetch)
  const view = render(<App />)
  submit()
  await screen.findByText('octocat/example-api')
  await user.click(button(/Security Red Team/))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('table', { name: 'Findings' })).toBeVisible()
  await user.click(button(/^Missing input validation/))
  expect(location.hash).toContain('/finding')
  view.unmount()
  render(<App />)
  expect(screen.getByRole('article')).toHaveTextContent('Suggested patch')
  await user.type(screen.getByLabelText('Comment (optional)'), '  Clear explanation  ')
  await user.click(button('Useful fix (+1)'))
  await screen.findByText('Useful fix · +1')
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    audit_id: 'aud_123',
    finding_id: 'sec-1',
    agent: 'security',
    vote: 1,
    comment: 'Clear explanation',
  })
  expect(localStorage.getItem('repoarena.history.v1')).not.toContain('Clear explanation')
})
it('keeps saved rows independent and handles removing the final bookmark', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.click(button('Audit history'))
  await user.click(screen.getAllByRole('button', { name: 'Save audit' })[2])
  await user.click(button('Saved audits'))
  expect(screen.getByRole('table')).toHaveTextContent('forma-co/forma-web')
  await user.click(button('Remove bookmark'))
  expect(screen.getByText(/Save an audit with the bookmark/)).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('shows the final score immediately when reduced motion is enabled', () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  render(<App />)
  expect(button(/Portfolio readiness 86/)).toHaveTextContent('86/100')
})

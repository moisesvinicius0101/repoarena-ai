import { expect, it, vi } from 'vitest'
import { findingsOf, githubUrl, parseAudit, runAudit, sendVote } from '../src/audit'
import { addReport, loadHistory, writeHistory } from '../src/history'
import { trends } from '../src/Charts'
import { makeSamples } from '../src/samples'

const url = 'https://github.com/octocat/example-api'
it('normalizes clone URLs and common pasted GitHub links', () => {
  for (const value of [
    url,
    url + '.git',
    url + '/?tab=readme',
    url + '#usage',
    ' github.com/octocat/example-api ',
  ]) {
    expect(githubUrl(value)).toBe(url)
  }
})
it.each([
  '',
  'github.com',
  'https://github.com/owner',
  'https://github.com.evil.invalid/a/b',
  'https://github.com/a/..',
  'https://example.com/a/b',
  'https://github.com/a/b/tree/main',
  'file:///a/b',
])('rejects invalid repository input %s', (input) => expect(() => githubUrl(input)).toThrow())
it('reads FastAPI bullet lists without fabricating scores or finding severities', async () => {
  const data = parseAudit(
    {
      repo_url: url,
      overall_score: 0,
      candidate_level: 'Junior',
      reward_signals_applied: 0,
      agents: {
        security: {
          score: 30,
          risk_level: 'Medium',
          findings: ['Review logs'],
          attack_simulations: [
            { vector: 'Logging', impact: 'Lost privacy', patch_fix: 'Redact personal details' },
          ],
        },
        architect: { score: 75, verdict: 'Good', findings: ['Refactor routes'] },
        recruiter: { findings: ['Readable identifiers'] },
      },
      next_steps: ['Add tests'],
    },
    url,
  )
  expect(data.recruiter.portfolio_readiness_score).toBe(0)
  expect(data.security.findings[0].patch).toBe('Redact personal details')
  expect(findingsOf(data)).toHaveLength(4)
  const fetch = vi.fn().mockResolvedValue(Response.json({ message: 'Recorded', total_signals: 1 }))
  vi.stubGlobal('fetch', fetch)
  await sendVote(data, findingsOf(data)[2], -1)
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    repo_url: url,
    agent_name: 'architect',
    finding_text: 'Refactor routes',
    reward: -1,
  })
})
it.each([404, 422, 429, 502])('propagates HTTP %i instead of showing a sample report', async (status) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ detail: 'Not available' }, { status })))
  await expect(runAudit(url, new AbortController().signal)).rejects.toThrow('Not available')
})
it.each([
  ['', 900000],
  ['invalid', 900000],
  ['-2', 900000],
  ['1200', 1200000],
] as const)('uses a bounded, configurable browser timeout with setting "%s"', async (setting, expected) => {
  vi.stubEnv('VITE_AUDIT_TIMEOUT_SECONDS', setting)
  const timeout = vi.spyOn(AbortSignal, 'timeout')
  const fetch = vi.fn().mockResolvedValue(Response.json(makeSamples()[0].data))
  vi.stubGlobal('fetch', fetch)
  try {
    await runAudit(url, new AbortController().signal)
    expect(timeout).toHaveBeenCalledWith(expected)
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally {
    timeout.mockRestore()
    vi.unstubAllEnvs()
  }
})
it('handles a timeout while reading the response body without submitting a duplicate audit', async () => {
  const controller = new AbortController()
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => {
      controller.abort(new DOMException('Timeout', 'TimeoutError'))
      throw controller.signal.reason
    },
  })
  vi.stubGlobal('fetch', fetch)
  await expect(runAudit(url, controller.signal)).rejects.toThrow('browser stopped waiting')
  expect(fetch).toHaveBeenCalledTimes(1)
})
it('handles a non-JSON size limit page from a proxy', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Too large', { status: 413 })))
  await expect(runAudit(url, new AbortController().signal)).rejects.toThrow('size limit')
})
it('rejects an invalid score or missing report', () => {
  const data = makeSamples()[0].data
  data.recruiter.portfolio_readiness_score = 101
  expect(() => parseAudit(data, url)).toThrow('incomplete')
  expect(() => parseAudit({}, url)).toThrow('incomplete')
})
it('accepts evidence reports with optional coverage, classifications and CWE omitted', () => {
  const { data } = makeSamples()[0]
  delete data.coverage
  for (const f of [...data.security.findings, ...data.architecture.findings]) {
    delete f.cwe
    delete f.evidence_classification
  }
  for (const row of data.recruiter.rubric!) delete row.evidence_classification
  expect(parseAudit(data, url)).toEqual(data)
})
it('requires five distinct criteria with total weight 100, evidence and explanations', () => {
  const { data } = makeSamples()[0]
  const rows = data.recruiter.rubric!
  for (const rubric of [
    undefined,
    rows.slice(1),
    [rows[0], rows[0], ...rows.slice(2)],
    [{ ...rows[0], weight_percent: 24 }, ...rows.slice(1)],
  ]) {
    expect(() => parseAudit({ ...data, recruiter: { ...data.recruiter, rubric } }, url)).toThrow('incomplete')
  }
  expect(() => parseAudit({ ...data, recruiter: { ...data.recruiter, score_explanation: '' } }, url)).toThrow(
    'incomplete',
  )
  data.architecture.findings = data.architecture.findings.map((f) => ({ ...f, evidence: undefined }))
  expect(() => parseAudit(data, url)).toThrow('incomplete')
})
it('keeps all demo scores consistent with their displayed weights', () => {
  for (const { data } of makeSamples()) {
    const rec = parseAudit(data, url).recruiter
    expect(rec.rubric!.reduce((sum, row) => sum + row.score * row.weight_percent, 0) / 100).toBe(
      rec.portfolio_readiness_score,
    )
  }
})
it('keeps all reports and bookmarks, deduplicates IDs and ignores invalid entries', () => {
  const first = { ...makeSamples()[0], saved: true }
  let reports = [first]
  for (let i = 0; i < 50; i++)
    reports = addReport(reports, { ...first, saved: false, data: { ...first.data, audit_id: 'a' + i } })
  expect(reports).toHaveLength(51)
  reports = addReport(reports, reports[0])
  expect(reports).toHaveLength(51)
  expect(writeHistory(reports)).toBe(true)
  expect(loadHistory().at(-1)).toEqual(first)
  localStorage.setItem('repoarena.history.v1', '[null,{}]')
  expect(loadHistory()).toEqual([])
})
it('plots only this repository, uses the last audit per period and leaves missing periods empty', () => {
  const [a, b] = makeSamples()
  a.time = +new Date(2026, 4, 20, 11)
  b.time = +new Date(2026, 4, 19, 11)
  const prior = { ...a, time: +new Date(2026, 4, 18, 11) }
  const series = trends([a, b, prior], a, 'Daily', false)
  expect(series.at(-1)?.values).toEqual([3, 2])
  expect(series.at(-2)?.values).toBeUndefined()
  expect(series.at(-3)?.values).toEqual([3, 2])
})

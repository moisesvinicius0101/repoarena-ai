import type { User } from 'firebase/auth'
import { z } from 'zod'

type Identity = Pick<User, 'getIdToken'>

const text = z.string().trim().min(1)
const classification = z.enum(['verified', 'documented', 'unverified', 'contradicted'])
const finding = z.object({
  finding_id: text,
  title: text,
  severity: text.toLowerCase(),
  file: z.string().nullish(),
  line: z.union([z.string(), z.number()]).nullish(),
  evidence: text.optional(),
  confidence: z.enum(['low', 'medium', 'high']).optional(),
  evidence_classification: classification.optional(),
  cwe: z.string().nullish(),
  finding_type: z.enum(['actual_problem', 'improvement_opportunity']).optional(),
  attack_scenario: z.string().nullish(),
  patch: z.string().nullish(),
  recommendation: z.string().nullish(),
  description: z.string().nullish(),
})
const score = z.number().min(0).max(100)
const report = z.object({ summary: z.string(), findings: z.array(finding), score: score.optional() })
const criterion = z.object({
  criterion: z.enum([
    'architecture_organization',
    'maintainability',
    'security_practices',
    'testing_reliability',
    'documentation',
  ]),
  weight_percent: score.int(),
  score: score.int(),
  rationale: text,
  evidence_classification: classification.optional(),
})
export type Criterion = z.infer<typeof criterion>
const rubric = z
  .array(criterion)
  .length(5)
  .refine(
    (rows) =>
      new Set(rows.map((row) => row.criterion)).size === 5 &&
      rows.reduce((sum, row) => sum + row.weight_percent, 0) === 100,
  )
const coverage = z.object({
  files_discovered: z.array(z.string()),
  files_analyzed: z.array(z.string()),
  files_excluded: z.array(z.string()),
  files_truncated: z.array(z.string()),
  files_not_available: z.array(z.string()),
})
export const auditSchema = z
  .object({
    audit_id: text,
    repository: text,
    files_analyzed: z.array(z.string()),
    coverage: coverage.optional(),
    security: report.extend({ risk_level: text.optional() }),
    architecture: report,
    repo_url: text.optional(),
    reward_signals_applied: z.number().optional(),
    recruiter: z
      .object({
        portfolio_readiness_score: score,
        project_maturity: z.enum(['Prototype', 'Developing', 'Production-oriented']).optional(),
        rubric: rubric.optional(),
        score_explanation: text.optional(),
        limitations: z.array(z.string()).optional(),
        candidate_level: text.optional(),
        strengths: z.array(z.string()),
        next_steps: z.array(z.string()),
        findings: z.array(finding).optional(),
      })
      .refine((rec) =>
        rec.project_maturity
          ? !!(
              rec.rubric &&
              rec.score_explanation &&
              rec.limitations &&
              Number.isInteger(rec.portfolio_readiness_score)
            )
          : !!rec.candidate_level && !rec.rubric && !rec.score_explanation && !rec.limitations,
      ),
  })
  .refine(({ recruiter, security, architecture }) => {
    // Earlier saved audits have no evidence fields or scoring rubric.
    if (!recruiter.project_maturity) return true
    return (
      security.findings.every((f) => f.evidence && f.confidence) &&
      architecture.findings.every((f) => f.evidence && f.confidence && f.finding_type)
    )
  })
export type Audit = z.infer<typeof auditSchema>

// Current FastAPI routes return structured findings. Older deployments
// returned agent bullet lists and used a different feedback payload.
const simulation = z.object({ vector: text, impact: text, patch_fix: text })
const agentReport = z.object({ score, findings: z.array(text) })
const apiSchema = z.object({
  repo_url: text,
  overall_score: score,
  candidate_level: text,
  reward_signals_applied: z.number().int().nonnegative(),
  next_steps: z.array(text),
  agents: z.object({
    security: agentReport.extend({ risk_level: text, attack_simulations: z.array(simulation) }),
    architect: agentReport.extend({ verdict: text }),
    recruiter: z.object({ findings: z.array(text) }),
  }),
})

export function parseAudit(body: unknown, url: string): Audit {
  const structured = auditSchema.safeParse(body)
  if (structured.success) return structured.data
  const raw = apiSchema.safeParse(body)
  if (!raw.success)
    throw new Error('The API returned an incomplete report. Check the backend response and retry.')
  const { agents, overall_score, candidate_level, reward_signals_applied, next_steps } = raw.data
  const { security, architect, recruiter } = agents
  const bullets = (list: string[]) =>
    list.map((title, i) => ({
      finding_id: 'bullet-' + i,
      title,
      severity: 'review',
    }))
  return {
    audit_id: crypto.randomUUID(),
    repository: url.slice('https://github.com/'.length),
    repo_url: url,
    files_analyzed: [],
    reward_signals_applied,
    security: {
      score: security.score,
      risk_level: security.risk_level,
      summary: security.risk_level + ' risk',
      findings: [
        ...security.attack_simulations.map((s, i) => ({
          finding_id: 'simulation-' + i,
          title: s.vector,
          attack_scenario: s.impact,
          patch: s.patch_fix,
          severity: 'simulation',
        })),
        ...bullets(security.findings),
      ],
    },
    architecture: {
      score: architect.score,
      summary: architect.verdict,
      findings: bullets(architect.findings),
    },
    recruiter: {
      portfolio_readiness_score: overall_score,
      candidate_level,
      strengths: [],
      findings: bullets(recruiter.findings),
      next_steps,
    },
  }
}
export type Agent = 'security' | 'architect' | 'recruiter'
export type Finding = z.infer<typeof finding> & { agent: Agent }
export type FeedbackTarget = Pick<Finding, 'agent' | 'finding_id' | 'title'>
// FastAPI registers one feedback ID for the whole portfolio review.
export const recruiterReport = {
  agent: 'recruiter',
  finding_id: 'recruiter_report',
  title: 'Tech Recruiter report',
} as const satisfies FeedbackTarget
export type Vote = 1 | -1
export const entrySchema = z.object({
  data: auditSchema,
  time: z.number(),
  saved: z.boolean(),
  votes: z.record(z.string(), z.union([z.literal(1), z.literal(-1)])),
})
export type Entry = z.infer<typeof entrySchema>

export const severityRank = ['critical', 'high', 'medium', 'low', 'info']
export function rank(severity: string) {
  const index = severityRank.indexOf(severity)
  return index === -1 ? severityRank.length : index
}
export function findingsOf(data: Audit): Finding[] {
  return [
    ...data.security.findings.map((f) => ({ ...f, agent: 'security' as const })),
    ...data.architecture.findings.map((f) => ({ ...f, agent: 'architect' as const })),
    ...(data.recruiter.findings ?? []).map((f) => ({ ...f, agent: 'recruiter' as const })),
  ].sort((a, b) => rank(a.severity) - rank(b.severity))
}
export const voteKey = (f: FeedbackTarget) => f.agent + ':' + f.finding_id
export const scoreOf = (entry: Entry) => entry.data.recruiter.portfolio_readiness_score
export const quantity = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's')

export function githubUrl(input: string) {
  const match =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([a-z\d](?:[a-z\d-]{0,37}[a-z\d])?)\/([a-z\d_.-]{1,104})\/?(?:[?#].*)?$/i.exec(
      input.trim(),
    )
  const name = match?.[2].replace(/\.git$/i, '')
  if (!match || !name || /^\.+$/.test(name) || name.length > 100) {
    throw new Error('Enter a public repository URL like https://github.com/owner/repo.')
  }
  return 'https://github.com/' + match[1] + '/' + name
}

const base = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')
// Both AI stages can retry on the server. The browser submits each audit only once.
function auditTimeoutMs() {
  const seconds = Number(import.meta.env.VITE_AUDIT_TIMEOUT_SECONDS)
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds * 1000 <= 2_147_483_647
    ? seconds * 1000
    : 15 * 60 * 1000
}
const unavailable = 'Cannot reach the audit API. Check that the backend is running, then try again.'
const errors: Record<number, string> = {
  404: 'Repository not found. Check the URL and make sure the repository is public.',
  413: 'This audit exceeds the server’s size limit. Try a smaller repository.',
  422: 'The API could not validate this request.',
  429: 'Rate limit reached. Please try again later.',
  502: 'An upstream service is unavailable. Please try again later.',
  504: 'The AI service timed out. Please try again later.',
}
const auditErrors: Record<string, string> = {
  'Audit request limit reached.':
    'Hourly audit limit reached. Try again later or open a report from your history.',
  'Repository analysis context exceeds the configured input limit.':
    'The selected files and repository details exceed the AI input limit. Try a smaller repository.',
  'Recruiter analysis context exceeds the configured input limit.':
    'The Tech Recruiter review exceeded the AI input limit. Try a smaller repository or ask the server administrator to review the limit.',
  'AI provider daily rate limit reached.':
    'The AI service has reached its daily quota. Try again after the quota resets.',
  'AI provider rate limit cooldown is active.':
    'AI audits are paused after a rate limit. Wait for the cooldown to end before trying again.',
  'AI provider rate limit reached.':
    'The AI service is handling too many requests. Wait a few minutes and try again.',
  'AI provider authentication failed.':
    'The AI service rejected the server’s credentials. Ask the server administrator to check the configuration.',
  'AI provider is temporarily unavailable.':
    'The AI service is temporarily unavailable. Please try again later.',
}
const feedbackErrors: Record<string, string> = {
  'Audit not found.': 'The server no longer has this audit. Run a new audit to submit feedback.',
  'Finding does not belong to this audit.':
    'The server could not match this finding. Run a new audit to submit feedback.',
  'Feedback request limit reached.':
    'Hourly feedback limit reached. Your vote was not saved. Try again later.',
}
async function post(path: '/audit' | '/feedback', payload: object, signal: AbortSignal, user?: Identity) {
  if (location.protocol === 'file:' && !base) {
    throw new Error(
      'This is the offline preview. Open the local app with the backend running to audit a repository.',
    )
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (user || import.meta.env.VITE_AUTH_ENABLED === 'true') {
    try {
      const token = await user?.getIdToken()
      if (!token) throw new Error()
      headers.Authorization = 'Bearer ' + token
    } catch {
      throw new Error('Could not verify your session. Sign in again to continue.')
    }
  }
  let response: Response
  let body: unknown
  try {
    response = await fetch(base + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    })
    body = await response.json().catch(() => undefined)
    signal.throwIfAborted()
  } catch {
    if (signal.reason?.name === 'TimeoutError') {
      throw new Error(
        path === '/audit'
          ? 'The browser stopped waiting for the audit. The server may still be working. Try again later.'
          : 'The request timed out. Please try again.',
      )
    }
    throw new Error(unavailable)
  }
  if (!response.ok) {
    const detail = z.object({ detail: z.string() }).safeParse(body)
    if (path === '/feedback' && detail.success && Object.hasOwn(feedbackErrors, detail.data.detail)) {
      throw new Error(feedbackErrors[detail.data.detail])
    }
    // The agent service can include raw provider errors in the FastAPI detail.
    // Keep those out of the dashboard, including any credential fragments.
    if (path === '/audit' && detail.success) {
      if (
        response.status === 401 &&
        ['Invalid GITHUB_TOKEN in .env file.', 'Invalid GitHub token.'].includes(detail.data.detail)
      ) {
        throw new Error(
          'GitHub rejected the server’s credentials. Ask the server administrator to check the GitHub token.',
        )
      }
      if (Object.hasOwn(auditErrors, detail.data.detail)) throw new Error(auditErrors[detail.data.detail])
      if (
        ['GROQ_API_KEY is not configured.', 'AI provider is not configured.'].includes(detail.data.detail)
      ) {
        throw new Error('AI audits are unavailable. The server needs a Groq API key.')
      }
      if (response.status === 504) throw new Error(errors[504])
      if (/^(?:LLM agent|AI agent|AI provider)\b/i.test(detail.data.detail)) {
        throw new Error('The AI service could not complete this audit. Please try again later.')
      }
    }
    if (detail.success && detail.data.detail !== 'Not Found') throw new Error(detail.data.detail)
    if (path === '/feedback') throw new Error('Feedback was not saved. Please try again.')
    throw new Error(errors[response.status] || unavailable)
  }
  return body
}

export async function runAudit(url: string, signal: AbortSignal, user?: Identity): Promise<Entry> {
  const normalized = githubUrl(url)
  const response = await post(
    '/audit',
    { repo_url: normalized },
    AbortSignal.any([signal, AbortSignal.timeout(auditTimeoutMs())]),
    user,
  )
  return { data: parseAudit(response, normalized), time: Date.now(), saved: false, votes: {} }
}

export async function sendVote(
  audit: Audit,
  f: FeedbackTarget,
  vote: Vote,
  comment?: string,
  user?: Identity,
) {
  if (audit.repo_url) {
    const result = await post(
      '/feedback',
      {
        repo_url: audit.repo_url,
        agent_name: f.agent,
        finding_text: f.title,
        reward: vote,
      },
      AbortSignal.timeout(20000),
      user,
    )
    const expected = z.object({ message: text, total_signals: z.number().int().nonnegative() })
    if (!expected.safeParse(result).success)
      throw new Error('The API did not confirm this vote. Check the backend before retrying.')
    return
  }
  const result = await post(
    '/feedback',
    {
      audit_id: audit.audit_id,
      finding_id: f.finding_id,
      agent: f.agent,
      vote,
      ...(comment?.trim() ? { comment: comment.trim() } : {}),
    },
    AbortSignal.timeout(20000),
    user,
  )
  const expected = z.object({
    status: z.literal('recorded'),
    finding_id: z.literal(f.finding_id),
    signal: z.literal(vote === 1 ? 'reward' : 'penalty'),
  })
  if (!expected.safeParse(result).success)
    throw new Error('The API did not confirm this vote. Check the backend before retrying.')
}

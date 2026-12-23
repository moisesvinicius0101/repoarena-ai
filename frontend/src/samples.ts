import type { Audit, Criterion, Entry } from './audit'

const security: Audit['security']['findings'] = [
  {
    finding_id: 'sec-1',
    title: 'Missing input validation',
    file: 'src/routes/users.ts',
    line: 42,
    severity: 'high',
    confidence: 'high',
    cwe: 'CWE-20',
    evidence_classification: 'verified',
    evidence:
      'The profile route passes the request body directly to users.update without checking the email format.',
    attack_scenario:
      'A malformed email address could be saved to a profile and prevent account notifications from reaching its owner.',
    recommendation: 'Validate the request body against the profile schema before saving changes.',
    patch: 'const profile = profileSchema.parse(req.body)\nawait users.update(userId, profile)',
  },
  {
    finding_id: 'sec-2',
    title: 'Sensitive data in request logs',
    file: 'src/lib/logger.ts',
    line: 27,
    severity: 'medium',
    confidence: 'high',
    cwe: 'CWE-532',
    evidence_classification: 'verified',
    evidence: 'The logger includes the complete account request body in the log entry.',
    attack_scenario: 'Request logs could retain private account details long after the request has finished.',
    recommendation: 'Keep only the request ID, route and status in application logs.',
    patch: 'logger.info({ requestId, route, status })',
  },
  {
    finding_id: 'sec-3',
    title: 'Missing cache policy',
    file: 'src/routes/account.ts',
    line: 16,
    severity: 'low',
    confidence: 'medium',
    evidence_classification: 'unverified',
    evidence: 'The route returns a profile without a cache directive. A downstream proxy may set one.',
    attack_scenario:
      'On a shared device, a cached profile could be visible to the next person using the browser.',
    recommendation: 'Disable caching of personalized account responses.',
    patch: "res.set('Cache-Control', 'no-store')",
  },
]
const architecture: Audit['architecture']['findings'] = [
  {
    finding_id: 'arc-1',
    title: 'Tight coupling in auth service',
    file: 'src/services/auth.ts',
    line: 18,
    severity: 'medium',
    confidence: 'high',
    finding_type: 'actual_problem',
    evidence_classification: 'verified',
    evidence: 'The authentication service creates its own database client as soon as the module loads.',
    recommendation:
      'Pass the user store into the authentication service. This lets unit tests use a small in-memory store instead of a database.',
  },
  {
    finding_id: 'arc-2',
    title: 'Duplicated response formatting',
    file: 'src/routes/products.ts',
    line: 62,
    severity: 'low',
    confidence: 'medium',
    finding_type: 'improvement_opportunity',
    evidence_classification: 'verified',
    evidence: 'The product list and product detail handlers each map the same six response fields.',
    recommendation:
      'Move response formatting into a shared serializer so product endpoints return consistent field names.',
  },
  {
    finding_id: 'arc-3',
    title: 'Repeated database calls',
    file: 'src/services/products.ts',
    line: 34,
    severity: 'medium',
    confidence: 'high',
    finding_type: 'actual_problem',
    evidence_classification: 'verified',
    evidence: 'The product loop loads each product’s details with a separate query.',
    recommendation:
      'Fetch related product details in a single batched query and map the results by product ID.',
  },
  {
    finding_id: 'arc-4',
    title: 'Mail service test coverage',
    file: 'src/services/mail.ts',
    severity: 'low',
    confidence: 'low',
    finding_type: 'improvement_opportunity',
    evidence_classification: 'unverified',
    evidence: 'The reviewed tests cover successful delivery. The sample may omit failure cases.',
    recommendation: 'Cover delivery failures with a test double for the mail provider.',
  },
]

const examples = [
  ['orbit-labs/orbit-api', 86, 3, 2, 4],
  ['nova-dev/nova-ui', 92, 1, 2, 132],
  ['forma-co/forma-web', 78, 2, 4, 360],
  ['lumen-io/lumen-core', 84, 2, 3, 1500],
  ['orbit-labs/orbit-api', 79, 3, 3, 2800],
] as const

function sampleRubric(score: number): Criterion[] {
  return [
    {
      criterion: 'architecture_organization',
      weight_percent: 25,
      score: score + 2,
      evidence_classification: 'verified',
      rationale: 'Routes follow domain boundaries. Authentication still creates its own database client.',
    },
    {
      criterion: 'maintainability',
      weight_percent: 20,
      score: score + 4,
      evidence_classification: 'verified',
      rationale: 'Shared types make the API easier to change. The product handlers repeat some formatting.',
    },
    {
      criterion: 'security_practices',
      weight_percent: 20,
      score: score - 6,
      evidence_classification: 'verified',
      rationale: 'The profile update route stores user input before validating it.',
    },
    {
      criterion: 'testing_reliability',
      weight_percent: 20,
      score: score - 5,
      evidence_classification: 'verified',
      rationale: 'Route tests cover successful requests. The reviewed cases leave invalid profiles untested.',
    },
    {
      criterion: 'documentation',
      weight_percent: 15,
      score: score + 6,
      evidence_classification: 'documented',
      rationale: 'Setup instructions include the API routes and expected environment variables.',
    },
  ]
}

function sampleFiles(i: number) {
  const files_analyzed = [
    'README.md',
    'package.json',
    'src/server.ts',
    'src/app.ts',
    'src/config.ts',
    'src/types.ts',
    'src/db/client.ts',
    'src/db/schema.ts',
    'src/routes/index.ts',
    'src/routes/users.ts',
    'src/routes/products.ts',
    'src/routes/account.ts',
    'src/services/auth.ts',
    'src/services/products.ts',
    'src/services/mail.ts',
    'src/lib/logger.ts',
    'src/lib/errors.ts',
    'tests/app.test.ts',
  ].filter((_, index) => index === 0 || index > i)
  return {
    files_analyzed,
    coverage: {
      files_analyzed,
      files_discovered: [...files_analyzed, 'package-lock.json', 'docs/deployment.md'],
      files_excluded: ['package-lock.json'],
      files_not_available: ['docs/deployment.md'],
      files_truncated: ['tests/app.test.ts'],
    },
  }
}

export function makeSamples(): Entry[] {
  const now = Date.now()
  return examples.map(([repository, score, sec, arch, minutes], i) => ({
    time: now - minutes * 60000,
    saved: false,
    votes: {},
    data: {
      audit_id: 'sample-' + i,
      repository,
      ...sampleFiles(i),
      security: {
        summary: 'Start with request validation. Check how the service handles account data at each step.',
        findings: security.slice(0, sec),
      },
      architecture: {
        summary:
          'Routes are organized by domain. A few shared dependencies make services harder to test in isolation.',
        findings: architecture.slice(0, arch),
      },
      recruiter: {
        portfolio_readiness_score: score,
        project_maturity: i === 1 ? 'Production-oriented' : 'Developing',
        score_explanation:
          'Clear documentation and consistent modules raise the score. Input validation and test coverage are the main areas for improvement.',
        rubric: sampleRubric(score),
        limitations: ['The test file was only partially reviewed. Deployment documentation was unavailable.'],
        strengths: ['Clear API documentation', 'Consistent module structure', 'Readable TypeScript types'],
        next_steps: [
          'Add tests for invalid profile data.',
          'Decouple the user store from authentication.',
          'Document the test setup and include a sample response in the README.',
        ],
      },
    },
  }))
}

export const sampleTrend = {
  Daily: [
    [4, 7],
    [6, 5],
    [3, 8],
    [9, 6],
    [7, 4],
    [5, 6],
    [3, 2],
  ],
  Weekly: [
    [7, 4],
    [4, 6],
    [6, 3],
    [9, 5],
    [4, 7],
    [5, 4],
    [2, 5],
    [3, 2],
  ],
  Monthly: [
    [1, 2],
    [5, 3],
    [4, 7],
    [8, 10],
    [5, 6],
    [6, 4],
    [2, 5],
    [3, 3],
    [1, 7],
    [2, 9],
    [5, 6],
    [3, 2],
  ],
}

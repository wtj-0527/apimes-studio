import { z } from 'zod'
import { CONNECTOR_LIMITS, type ConnectorSourceTriggerEvent } from '@apimes-cloud/connector-contract'
import { numeric, repo } from './github-auth.js'
import { OWN_MARK } from './github-requests.js'

export const eventBase = z.object({ action: z.string(), installation: z.object({ id: numeric }) })
export const eventSender = z.object({
  id: numeric,
  login: z.string().max(100),
  type: z.string()
})
export const inRepo = eventBase.extend({ repository: repo, sender: eventSender })

const sha = z.string().regex(/^[0-9a-f]{40}$/)
export const suite = z.object({
  id: numeric,
  status: z.string().nullable(),
  conclusion: z.string().nullable(),
  latest_check_runs_count: z.number().int().nonnegative().optional(),
  app: z.object({ name: z.string() }).nullable().optional()
})
export const checkSuite = inRepo.extend({
  check_suite: suite.extend({
    head_sha: sha,
    head_branch: z.string().nullish(),
    updated_at: z.iso.datetime(),
    pull_requests: z.array(
      z.object({ number: z.number().int().positive(), head: z.object({ sha }) })
    )
  })
})

/** One GitHub event as rules match it and deliveries quote it. */
export type GitHubEvent = {
  installation: string
  repository: z.infer<typeof repo>
  event: string
  number?: number
  sender: z.infer<typeof eventSender>
  // A person's doing, which never starts the owner's own bot: it acts as its owner on GitHub.
  personal: boolean
  key: string
  occurredAt: number
  text: string
  url: string
  // Only for the host linked to this GitHub user: whose review was asked for, or who was assigned.
  to?: string
  // Only for hosts whose linked user this text mentions.
  mentionedIn?: string
  label?: string
  run?: string
  pr?: ConnectorSourceTriggerEvent['pr']
  // Only for hosts whose linked user may see such alerts on GitHub.
  alert?: 'code' | 'secret'
  // Its text says Studio wrote it.
  ours?: boolean
}

/** Events GitHub itself reports, whoever set them off. */
export const REPORTED_EVENTS = new Set([
  'ci_failed',
  'ci_passed',
  'ci_finished',
  'pr_conflicted',
  'deploy_finished',
  'security_alert',
  'workflow_finished'
])

// Events a stranger can make in bulk on a public repository, or GitHub on its own.
export const FLOOD_EVENTS: Partial<Record<string, string>> = {
  issue_opened: 'opened',
  pr_opened: 'pr_opened',
  security_alert: 'security_alert'
}
// So can these, but most start nothing: only what would reach a host counts, against that host.
export const HOST_FLOOD_EVENTS = new Set(['mentioned', 'pr_ready', 'labeled'])

/** What each later event needs from the app, by GitHub's permission names. */
export const PERMISSION_EVENTS = [
  { event: 'workflow_finished', feature: 'triggers.workflows', any: { actions: 'workflow_run' } },
  {
    event: 'deploy_finished',
    feature: 'triggers.deployments',
    any: { deployments: 'deployment_status' }
  },
  {
    event: 'security_alert',
    feature: 'triggers.security_alerts',
    any: {
      vulnerability_alerts: 'dependabot_alert',
      security_events: 'code_scanning_alert',
      secret_scanning_alerts: 'secret_scanning_alert'
    }
  }
] as const

export const GITHUB4_KINDS = new Set([
  'pull_request',
  'issues',
  'workflow_run',
  'deployment_status',
  'dependabot_alert',
  'code_scanning_alert',
  'secret_scanning_alert'
])

export const clip = (text: string) => text.slice(0, CONNECTOR_LIMITS.maxTriggerTextLength)

const at = z.iso.datetime({ offset: true })
const positive = z.number().int().positive()
const account = z.object({ id: numeric })
const pull = inRepo.extend({
  pull_request: z.object({
    number: positive,
    title: z.string(),
    body: z.string().nullish(),
    draft: z.boolean().nullish(),
    updated_at: at,
    created_at: at,
    head: z.object({
      ref: z.string(),
      sha: z.string(),
      repo: z.object({ id: numeric }).nullish()
    })
  }),
  requested_reviewer: account.nullish(),
  assignee: account.nullish(),
  label: z.object({ name: z.string() }).nullish()
})
const issue = inRepo.extend({
  issue: z.object({
    number: positive,
    title: z.string(),
    updated_at: at,
    closed_at: at.nullish()
  }),
  assignee: account.nullish(),
  label: z.object({ name: z.string() }).nullish()
})
const PULL_EVENTS: Partial<Record<string, string>> = {
  opened: 'pr_opened',
  synchronize: 'pr_pushed',
  ready_for_review: 'pr_ready',
  review_requested: 'review_requested',
  assigned: 'assigned',
  labeled: 'labeled'
}
const ISSUE_EVENTS: Partial<Record<string, string>> = {
  assigned: 'assigned',
  labeled: 'labeled',
  closed: 'issue_closed'
}

type Item = {
  number: number
  title: string
  updated_at: string
}
type Change = z.infer<typeof inRepo> & {
  label?: { name: string } | null | undefined
}
function changed(
  p: Change,
  event: string,
  path: 'pull' | 'issues',
  item: Item,
  to?: string
): GitHubEvent {
  const { id, full_name: name } = p.repository
  const occurredAt = Date.parse(item.updated_at)
  const label = event === 'labeled' ? p.label?.name : undefined
  return {
    installation: p.installation.id,
    repository: p.repository,
    event,
    number: item.number,
    sender: p.sender,
    personal: true,
    key: [id, item.number, event, occurredAt, ...(to ? [to] : []), ...(label ? [label] : [])]
      .join(':')
      .slice(0, 256),
    occurredAt,
    text: clip(label ? `${label}: ${item.title}` : item.title),
    url: `https://github.com/${name}/${path}/${item.number}`,
    ...(to ? { to } : {}),
    ...(label ? { label } : {})
  }
}

/** The pull request and issue changes that come with permissions the app has always had. */
export function changeEvents(kind: string, action: string, payload: unknown): GitHubEvent[] {
  const event =
    kind === 'pull_request'
      ? PULL_EVENTS[action]
      : kind === 'issues'
        ? ISSUE_EVENTS[action]
        : undefined
  if (!event) {
    return []
  }
  if (kind === 'issues') {
    const p = issue.parse(payload)
    const to = event === 'assigned' ? p.assignee?.id : undefined
    if ((event === 'assigned' && !to) || (event === 'labeled' && !p.label)) {
      return []
    }
    return [changed(p, event, 'issues', p.issue, to)]
  }
  const p = pull.parse(payload)
  const { pull_request: pr, repository } = p
  const to =
    event === 'assigned'
      ? p.assignee?.id
      : event === 'review_requested'
        ? p.requested_reviewer?.id
        : undefined
  // A team's review was asked for: the app can't tell who is on it.
  if (((event === 'assigned' || event === 'review_requested') && !to) || (event === 'labeled' && !p.label)) {
    return []
  }
  const found = changed(p, event, 'pull', pr, to)
  if (event === 'pr_pushed') {
    found.key = [repository.id, pr.number, event, pr.head.sha].join(':')
  }
  if (event === 'pr_opened') {
    found.key = [repository.id, pr.number, event].join(':')
    found.ours = pr.body?.includes(OWN_MARK) === true
    found.pr = {
      repoId: repository.id,
      number: pr.number,
      headRef: pr.head.ref.slice(0, 256),
      headSha: pr.head.sha,
      ...(pr.head.repo ? { headRepoId: pr.head.repo.id } : {})
    }
  }
  return [found]
}

const GITHUB = { id: '9919', login: 'github', type: 'Organization' }
const reported = eventBase.extend({ repository: repo, sender: eventSender.nullish() })
const workflowRun = reported.extend({
  workflow_run: z.object({
    id: numeric,
    run_attempt: positive,
    name: z.string().nullish(),
    display_title: z.string().nullish(),
    head_branch: z.string().nullish(),
    conclusion: z.string().nullable(),
    html_url: z.url(),
    updated_at: at
  })
})
const deployment = reported.extend({
  deployment_status: z.object({
    id: numeric,
    state: z.string(),
    environment: z.string().nullish(),
    created_at: at
  }),
  deployment: z.object({ id: numeric, ref: z.string(), environment: z.string().nullish() })
})
const alertBase = z.object({ number: positive, html_url: z.url(), created_at: at })
const dependabot = reported.extend({
  alert: alertBase.extend({
    security_advisory: z.object({ summary: z.string(), severity: z.string() })
  })
})
const codeScanning = reported.extend({
  alert: alertBase.extend({
    rule: z.object({
      description: z.string().nullish(),
      severity: z.string().nullish(),
      security_severity_level: z.string().nullish()
    })
  })
})
const secretScanning = reported.extend({
  alert: alertBase.extend({ secret_type_display_name: z.string().nullish() })
})
// So nothing people wrote can pass for the [conclusion=…] a rule waits for.
const plain = (text: string) => text.replaceAll('[', '［').replaceAll(']', '］')

function report(
  p: z.infer<typeof reported>,
  event: string,
  key: string,
  when: string,
  text: string,
  url: string
): GitHubEvent {
  return {
    installation: p.installation.id,
    repository: p.repository,
    event,
    sender: p.sender ?? GITHUB,
    personal: false,
    key: [p.repository.id, event, key].join(':'),
    occurredAt: Date.parse(when),
    text: clip(text),
    url
  }
}

/** Workflow runs, deployments and security alerts: each needs a permission of its own. */
export function reportEvents(kind: string, action: string, payload: unknown): GitHubEvent[] {
  if (kind === 'workflow_run' && action === 'completed') {
    const p = workflowRun.parse(payload)
    const run = p.workflow_run
    const title = [run.name, run.display_title, run.head_branch].filter(Boolean).join(' · ')
    const end = ` [conclusion=${run.conclusion ?? 'unknown'}]`
    const text = plain(title).slice(0, CONNECTOR_LIMITS.maxTriggerTextLength - end.length) + end
    return [
      {
        ...report(
          p,
          'workflow_finished',
          `${run.id}:${run.run_attempt}`,
          run.updated_at,
          text,
          run.html_url
        ),
        run: run.id
      }
    ]
  }
  if (kind === 'deployment_status' && action === 'created') {
    const p = deployment.parse(payload)
    const { deployment_status: status, deployment: made } = p
    if (!['success', 'failure', 'error'].includes(status.state)) {
      return []
    }
    const place = status.environment ?? made.environment ?? made.ref
    return [
      report(
        p,
        'deploy_finished',
        `${made.id}:${status.id}`,
        status.created_at,
        `${status.state}: ${place} (${made.ref})`,
        `https://github.com/${p.repository.full_name}/deployments`
      )
    ]
  }
  if (action !== 'created') {
    return []
  }
  // Only the title, the severity and the link leave GitHub: never the secret, the code or its place.
  const alert = (
    p: z.infer<typeof reported> & { alert: z.infer<typeof alertBase> },
    title: string,
    severity: string,
    sees: 'code' | 'secret'
  ): GitHubEvent[] => [
    {
      ...report(
        p,
        'security_alert',
        `${kind}:${p.alert.number}`,
        p.alert.created_at,
        `${severity}: ${title}`,
        p.alert.html_url
      ),
      alert: sees
    }
  ]
  if (kind === 'dependabot_alert') {
    const p = dependabot.parse(payload)
    const { summary, severity } = p.alert.security_advisory
    return alert(p, summary, severity, 'code')
  }
  if (kind === 'code_scanning_alert') {
    const p = codeScanning.parse(payload)
    const { rule } = p.alert
    return alert(
      p,
      rule.description ?? 'Code scanning alert',
      rule.security_severity_level ?? rule.severity ?? 'unknown',
      'code'
    )
  }
  if (kind === 'secret_scanning_alert') {
    const p = secretScanning.parse(payload)
    return alert(p, p.alert.secret_type_display_name ?? 'Secret scanning alert', 'high', 'secret')
  }
  return []
}

/** Whether `text` mentions this login as GitHub would, outside quotes and code. */
export function mentions(text: string, login: string) {
  const words = text
    .replace(/(```|~~~)[\s\S]*?(\1|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/^\s*>.*$/gm, ' ')
  const name = login.replace(/[^A-Za-z0-9_-]/g, '')
  return new RegExp(`(^|[^A-Za-z0-9_/.-])@${name}(?![A-Za-z0-9_-]|/)`, 'i').test(words)
}

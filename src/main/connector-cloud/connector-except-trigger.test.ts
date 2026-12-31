import { describe, expect, it, vi } from 'vitest'
import { ConnectorDelivery } from '../../shared/connectors/connector-cloud-contract'
import type { Automation } from '../../shared/automations/automation-definition'
import { dispatchDelivery } from './connector-deliveries'
import { runTriggerDelivery } from './connector-triggers'
import { fakeSeam } from './fake-connector-seam.test-fixture'
import type { WorkspaceBotOwner } from '../../shared/worktree/types'
import { isBotOwnPullRequest } from '../bots/automations/bot-own-pull-request'

const AUTOMATION: Pick<Automation, 'id' | 'bot' | 'on'> = {
  id: 'auto-1',
  bot: { botId: 'agent-1', runsIn: 'new', resultsTo: 'chat' },
  on: [
    {
      id: 'rule-1',
      source: 'linear',
      event: 'issue_moved',
      in: ['ENG'],
      from: ['user-sam', 'user-service'],
      exceptFrom: ['user-service']
    }
  ]
}

function deliveryFrom(actorId: string) {
  const parsed = ConnectorDelivery.parse({
    kind: 'trigger',
    deliveryId: `del-${actorId}`,
    expiresAt: 2_000_000,
    conversation: { source: 'linear', externalId: `trigger:${actorId}` },
    automationId: AUTOMATION.id,
    triggerId: 'rule-1',
    botId: 'agent-1',
    event: {
      key: `issue:1:${actorId}`,
      occurredAt: 1_000_000,
      actorId,
      place: 'ENG'
    }
  })
  if (parsed.kind !== 'trigger') {
    throw new Error('not a trigger delivery')
  }
  return parsed
}

describe('desktop trigger delivery exceptFrom re-check', () => {
  it('drops deliveries from an excepted actor and accepts other allowed actors', async () => {
    const run = vi.fn(async () => ({ id: 'run-1' }))
    const deps = {
      automations: [AUTOMATION],
      bots: [{ id: 'agent-1' }],
      webhook: () => false,
      run,
      ownPullRequest: async () => false
    }

    expect(await runTriggerDelivery(deps, deliveryFrom('user-service'))).toBe(false)
    expect(run).not.toHaveBeenCalled()

    expect(await runTriggerDelivery(deps, deliveryFrom('user-sam'))).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith(
      'auto-1',
      expect.objectContaining({ source: 'linear', event: 'issue_moved', actorId: 'user-sam' })
    )
  })
})

describe('a pull request the owner’s account opened', () => {
  const PULL_RULE: Pick<Automation, 'id' | 'bot' | 'on'> = {
    ...AUTOMATION,
    on: [{ id: 'rule-1', source: 'github', event: 'pr_opened', in: ['acme/web'], fromOwner: true }]
  }
  const HEAD = {
    repoId: '20',
    number: 9,
    headRef: 'fix-login',
    headSha: 'a'.repeat(40),
    headRepoId: '20'
  }

  async function runs(
    pr: Partial<typeof HEAD> | undefined,
    workspace: {
      branch?: string
      repo?: string
      owner?: Partial<WorkspaceBotOwner>
      pairedBranch?: string
    } = {}
  ): Promise<boolean> {
    const delivery = ConnectorDelivery.parse({
      kind: 'trigger',
      deliveryId: 'del-pull',
      expiresAt: 2_000_000,
      conversation: { source: 'github', externalId: 'github:1:20:9' },
      automationId: 'auto-1',
      triggerId: 'rule-1',
      botId: 'agent-1',
      event: {
        key: '20:9:pr_opened',
        occurredAt: 1_000_000,
        actorId: '42',
        fromOwner: true,
        place: 'Acme/web',
        ...(pr ? { pr } : {})
      }
    })
    if (delivery.kind !== 'trigger') {
      throw new Error('not a trigger delivery')
    }
    return runTriggerDelivery(
      {
        automations: [PULL_RULE],
        bots: [{ id: 'agent-1' }],
        webhook: () => false,
        run: async () => ({ id: 'run-1' }),
        ownPullRequest: (pull) =>
          isBotOwnPullRequest(
            {
              workspaces: () => ({
                'repo-1::/work/fix-login': {
                  botOwner: {
                    installationId: 'here',
                    botId: 'agent-1',
                    how: 'created',
                    ...workspace.owner
                  }
                }
              }),
              checkout: async () => ({ branch: workspace.branch ?? 'refs/heads/fix-login' }),
              repository: async () => ({ owner: 'acme', repo: workspace.repo ?? 'web' }),
              pairedComputers: async () => [{ environmentId: 'off' }, { environmentId: 'mini' }],
              pairedWorkspaces: async (environmentId) => {
                if (environmentId === 'off') {
                  throw new Error('offline')
                }
                return [
                  {
                    repoId: 'repo-9',
                    branch: workspace.pairedBranch ?? 'refs/heads/elsewhere',
                    botOwner: { installationId: 'here', botId: 'agent-1', how: 'created' }
                  }
                ]
              },
              pairedRepository: async () => ({ owner: 'acme', repo: 'web' })
            },
            pull
          )
      },
      delivery
    )
  }

  it('never wakes the bot whose own workspace the branch is', async () => {
    expect(await runs(HEAD)).toBe(false)
    // A worker it sent to a paired computer.
    expect(await runs(HEAD, { branch: 'main', pairedBranch: 'fix-login' })).toBe(false)
  })

  it('wakes it on the owner’s own pull request', async () => {
    expect(await runs(HEAD, { branch: 'refs/heads/other' })).toBe(true)
    expect(await runs(HEAD, { repo: 'api' })).toBe(true)
    expect(await runs(HEAD, { owner: { botId: 'agent-2' } })).toBe(true)
    // The owner's workspace, handed to the bot later.
    expect(await runs(HEAD, { owner: { how: 'handed-over' } })).toBe(true)
    expect(await runs({ ...HEAD, headRepoId: '21' })).toBe(true)
  })

  it('wakes it when the event doesn’t say which branch, or whose', async () => {
    expect(await runs(undefined)).toBe(true)
    expect(await runs({ ...HEAD, headRepoId: undefined })).toBe(true)
  })
})

it("marks a thread event's run with the account whose cloud brought it, so no other account gets its answer", async () => {
  const run = vi.fn(async () => ({ id: 'run-1' }))
  const deps = {
    automations: [AUTOMATION],
    bots: [{ id: 'agent-1' }],
    webhook: () => false,
    ownPullRequest: async () => false,
    run
  }
  const dispatched = dispatchDelivery(
    fakeSeam().seam,
    { account: 'user-a' },
    { runTrigger: (delivery) => runTriggerDelivery(deps, delivery) },
    { ...deliveryFrom('user-sam'), inThread: true },
    () => 60_000
  )
  await dispatched?.done
  expect(run).toHaveBeenCalledWith('auto-1', expect.objectContaining({ account: 'user-a' }))
})

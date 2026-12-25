import { expect, it } from 'vitest'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import { projectChats, paneAddress } from './share-projects'

function chat(id: string, parent?: string): HomeAgentEntry {
  return {
    worktreeId: 'wt',
    repo: 'Repo',
    workspaceName: 'Branch',
    branch: 'branch',
    agent: {
      paneKey: chatPaneKey(id),
      parentPaneKey: parent ? chatPaneKey(parent) : null,
      state: 'done',
      agentType: 'claude',
      prompt: id,
      displayName: id,
      taskTitle: null,
      lastAssistantMessage: null,
      toolName: null,
      toolInput: null,
      interrupted: false,
      stateStartedAt: 1,
      updatedAt: 1
    }
  }
}
it('keeps independent chats beside workers and resolves parents only on the same execution host', () => {
  const terminal = chat('terminal')
  terminal.agent.paneKey = 'terminal:1'
  const closed = chat('closed')
  closed.agent.activity = { listed: false }
  const automatic = chat('auto')
  automatic.agent.botLatestRequest = { from: 'automation', name: 'daily' }
  const child = chat('child')
  child.agent.activity = {
    listed: true,
    childOf: chatPaneKey('lead'),
    title: 'child',
    status: 'done',
    sortAt: 1,
    clearable: true,
    unread: false
  }
  const rows = projectChats(
    { id: 'pc', name: 'PC' },
    {
      hostId: 'pc',
      totalWorktrees: 1,
      activeCount: 0,
      agents: [
        chat('lead'),
        child,
        chat('legacy', 'lead'),
        chat('assigned'),
        chat('independent'),
        terminal,
        closed,
        automatic,
        chat('bot-group-member-seat'),
        { ...chat('remote', 'lead'), executionHost: { id: 'runtime:other', label: 'Other' } }
      ]
    },
    new Map([[paneAddress(undefined, chatPaneKey('assigned')), 'Atlas']])
  )
  expect(
    rows
      .filter((row) => !row.workerOf)
      .map((row) => row.sessionId)
      .sort()
  ).toEqual(['independent', 'lead', 'remote'])
  expect(
    rows
      .filter((row) => row.workerOf)
      .map((row) => [row.sessionId, row.workerOf])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  ).toEqual([
    ['assigned', 'Atlas'],
    ['child', 'lead'],
    ['legacy', 'lead']
  ])
})

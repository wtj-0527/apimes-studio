import type * as React from 'react'
import { GITHUB_ID_PATTERN, type RepositoryRequest } from '../connector-bot-github-contract'

export function createGitHubRepositoryRuleHook(useState: typeof React.useState) {
  return function useGitHubRepositoryRule<
    T extends {
      id: string
      name: string
      paused: boolean
      github: { removedInstallationIds?: readonly string[] } | null
    }
  >(
    bots: readonly T[],
    scope: RepositoryRequest,
    save: (request: RepositoryRequest) => Promise<boolean>
  ) {
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(false)
    const [botId, choose] = useState(scope.rule?.botId ?? null)
    const [ids, setIds] = useState(scope.rule?.userIds.join(', ') ?? '')
    const choices = bots.filter(
      (b) =>
        !b.paused && b.github && !b.github.removedInstallationIds?.includes(scope.installationId)
    )
    const userIds = [
      ...new Set(
        ids
          .trim()
          .split(/[，,\s]+/)
          .filter(Boolean)
      )
    ]
    const valid =
      botId === null ||
      (choices.some((b) => b.id === botId) &&
        userIds.length <= 50 &&
        userIds.every((id) => GITHUB_ID_PATTERN.test(id)))
    async function submit() {
      if (!valid || busy) {
        return
      }
      setBusy(true)
      try {
        if (await save({ ...scope, rule: botId ? { botId, userIds } : null })) {
          setOpen(false)
        }
      } finally {
        setBusy(false)
      }
    }
    return { open, setOpen, choices, botId, choose, ids, setIds, busy, valid, submit }
  }
}

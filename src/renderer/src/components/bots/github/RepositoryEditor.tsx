import { Input } from '@/components/ui/input'
import { createGitHubRepositoryRuleHook } from '../../../../../shared/bots/use-github-repository-rule'
import React from 'react'
import { refreshAfterConnectorConnect } from '@/lib/connector-connect-refresh'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostLabel } from '../hosts/use-bot-host-label'
import { useHostBots } from '@/lib/bot-catalog'
import { botGitHubCalls } from '@/lib/bot-connector-host-calls'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { ConnectorDefaultBotPicker } from '../connectors/ConnectorDefaultBotPicker'
import { botGitHubErrorMessage } from './bot-github-copy'
import type {
  ConnectorGitHubInstallation,
  RepositoryRequest
} from '../../../../../shared/connector-bot-github-contract'
const useGitHubRepositoryRule = createGitHubRepositoryRuleHook(React.useState)

export function repositoryEditor(hostId: ExecutionHostId, userId: string) {
  return (
    installationId: string,
    repo: NonNullable<ConnectorGitHubInstallation['repositories']>[number]
  ) =>
    // Only an older rule shows, to clear it: which bot works in a repository is now set on the bot.
    repo.repoId && repo.rule ? (
      <RepositoryEditor
        key={JSON.stringify([userId, repo.rule])}
        hostId={hostId}
        scope={{
          userId,
          installationId,
          repoId: repo.repoId,
          rule: repo.rule
        }}
      />
    ) : null
}
function RepositoryEditor({
  hostId,
  scope
}: {
  hostId: ExecutionHostId
  scope: RepositoryRequest
}) {
  const t = useTranslate()
  const hostName = useBotHostLabel(hostId)
  const bots = useHostBots(hostId)
  const editor = useGitHubRepositoryRule(bots, scope, async (request) => {
    const result = await botGitHubCalls(hostId).setRepositoryRule(request)
    if (!result.ok) {
      toast.error(botGitHubErrorMessage(result.error, hostName))
    }
    await refreshAfterConnectorConnect('github', hostId)
    return result.ok
  })
  const inherit = t('bots.github.inherit', 'Use account rules')
  const label = t('bots.github.repoBot', 'Repository bot')
  const ids = t(
    'bots.github.repoUsers',
    'Only me unless GitHub user IDs are added (comma-separated, up to 50)'
  )
  return (
    <div className="space-y-2 px-8 pb-2">
      <Button variant="outline" size="sm" onClick={() => editor.setOpen(!editor.open)}>
        {scope.rule ? (bots.find((b) => b.id === scope.rule?.botId)?.name ?? label) : inherit}
      </Button>
      {editor.open && (
        <>
          <ConnectorDefaultBotPicker
            bots={editor.choices}
            defaultBotId={editor.botId}
            ariaLabel={label}
            askEachTimeLabel={inherit}
            onChoose={async (id) => editor.choose(id)}
          />
          {editor.botId && (
            <label className="block text-xs text-muted-foreground">
              {ids}
              <Input
                value={editor.ids}
                onChange={(e) => editor.setIds(e.target.value)}
                aria-invalid={!editor.valid}
              />
            </label>
          )}
          <Button
            size="sm"
            disabled={editor.busy || !editor.valid}
            onClick={() => void editor.submit()}
          >
            {t('common.save', 'Save')}
          </Button>
        </>
      )}
    </div>
  )
}

import type { ConnectorGitHubInstallation } from '../connector-bot-github-contract'

/** Events that need a permission an earlier installation of the app hasn't agreed to. */
export const GITHUB_PERMISSION_EVENTS = [
  'workflow_finished',
  'deploy_finished',
  'security_alert'
] as const
export type GitHubPermissionEvent = (typeof GITHUB_PERMISSION_EVENTS)[number]

export function gitHubMissingEvents(
  installation: Pick<ConnectorGitHubInstallation, 'missingEvents'> | null | undefined
): GitHubPermissionEvent[] {
  return GITHUB_PERMISSION_EVENTS.filter((event) => installation?.missingEvents?.includes(event))
}

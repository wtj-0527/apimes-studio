import { z } from 'zod'
import { CONNECTOR_PATHS } from '../../shared/connectors/connector-cloud-contract'
import { offAnswer } from './bots-cloud-answer'
import type { ConnectorCloud } from './connector-cloud'
import {
  BOT_GITHUB_OFF,
  ConnectorGitHubState,
  ConnectorGitHubUsersResponse,
  type RepositoryRequest
} from '../../shared/connector-bot-github-contract'
export const gitHubAnswer = offAnswer(BOT_GITHUB_OFF)
export function githubCloudClient(cloud: Pick<ConnectorCloud, 'call'>) {
  return {
    githubState: async () =>
      gitHubAnswer(
        await cloud.call(`${CONNECTOR_PATHS.github}/state`, undefined, ConnectorGitHubState, {
          method: 'GET'
        })
      ),
    /** One linked GitHub user; none unlinks the account as an older cloud does. */
    unlinkGitHub: async (userId?: string) =>
      gitHubAnswer(
        await cloud.call(
          `${CONNECTOR_PATHS.github}/link${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`,
          undefined,
          z.undefined(),
          { method: 'DELETE' }
        )
      ),
    githubUsers: async (query: string) =>
      gitHubAnswer(
        await cloud.call(
          `${CONNECTOR_PATHS.github}/users?q=${encodeURIComponent(query)}`,
          undefined,
          ConnectorGitHubUsersResponse,
          { method: 'GET' }
        )
      ),
    setGitHubRepositoryRule: async (params: RepositoryRequest) =>
      gitHubAnswer(
        await cloud.call(
          `${CONNECTOR_PATHS.github}/repository-rule`,
          { ...params, v: 1 },
          z.undefined(),
          { method: 'PUT' }
        )
      ),
    /** Null clears it, so a comment naming none asks which one; `userId` picks the linked user. */
    setGitHubDefaultBot: async (botId: string | null, userId?: string) =>
      offAnswer('github_default_unsupported')(
        await cloud.call(
          `${CONNECTOR_PATHS.github}/default-bot`,
          userId ? { v: 1, botId, userId } : { v: 1, botId },
          z.undefined(),
          { method: 'PUT' }
        )
      )
  }
}

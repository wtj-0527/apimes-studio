import type { ConnectorBotGoogle } from './connector-bot-google'

import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'

import type { ConnectorGitHubInstallations } from './connector-github-installations'
import type { ConnectorRuntimeKind } from './connector-machine'
import type { ConnectorPlacesStore } from './connector-places'

import type { WebhookHostService } from '../webhooks/webhook-host-service'

import type { ExternalConversationLinkStore } from '../external-conversations/external-conversation-links'
export type ConnectorCloudStore = ConnectorPlacesStore &
  ExternalConversationLinkStore &
  Pick<RuntimeStore, 'getSettings' | 'onSettingsChanged' | 'flushPendingOrThrowAsync'> &
  Required<Pick<RuntimeStore, 'listAutomations' | 'listAutomationRuns'>>
export type ConnectorCloudHost = {
  runtime: OrcaRuntimeService
  store: ConnectorCloudStore
  /** This host's own data folder: its Orca account and install id, never another computer's. */
  userDataPath: string
  kind: ConnectorRuntimeKind
  isFenced: () => boolean
  gitHubInstallations: ConnectorGitHubInstallations
  webhooks: Pick<
    WebhookHostService,
    'receive' | 'notice' | 'helloAnswered' | 'pausing' | 'onConfirmed'
  >
  google: ConnectorBotGoogle
  /** Called right after a PUT /hello succeeds on the cloud. */
  onHelloAnswered?: () => void
}

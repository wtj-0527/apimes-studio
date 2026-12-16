import type {
  ConnectorActErrorCode,
  ConnectorActionArgs
} from '../../../../shared/connector-action-contract'
import {
  CONNECTOR_CLOUD_POST_CARD_FEATURE,
  CONNECTOR_CLOUD_REPLY_CARD_FEATURE,
  CONNECTOR_CLOUD_REPLY_CHOICES_FEATURE,
  CONNECTOR_CLOUD_REPLY_CHOICES_REF_FEATURE
} from '../../../../shared/connector-cloud-features'

/** A refusal whose code the CLI reads and whose message a bot can act on. */
export class ConnectorActError extends Error {
  constructor(
    readonly code: ConnectorActErrorCode,
    message: string
  ) {
    super(message)
  }
}

export function requireCardCapability(
  proactive: boolean,
  features: ReadonlySet<string> | null
): void {
  const feature = proactive ? CONNECTOR_CLOUD_POST_CARD_FEATURE : CONNECTOR_CLOUD_REPLY_CARD_FEATURE
  if (!features?.has(feature)) {
    throw proactive
      ? new ConnectorActError(
          'cloud_lacks_post_card',
          "This connector service doesn't support cards on `orca slack post` yet. Nothing was posted."
        )
      : new ConnectorActError(
          'cloud_lacks_reply_card',
          "Orca Cloud can't post cards yet; nothing was posted. Put it in --text instead."
        )
  }
}

export function requireChoicesCapability(
  args: Pick<ConnectorActionArgs, 'choices' | 'clearChoices'>,
  features: ReadonlySet<string> | null
): void {
  if (args.choices && !features?.has(CONNECTOR_CLOUD_REPLY_CHOICES_FEATURE)) {
    throw new ConnectorActError(
      'cloud_lacks_reply_choices',
      "Orca Cloud can't put buttons on a reply yet; nothing was posted. List the options in --text and ask them to answer in words."
    )
  }
  if (args.clearChoices && !features?.has(CONNECTOR_CLOUD_REPLY_CHOICES_REF_FEATURE)) {
    throw new ConnectorActError(
      'cloud_lacks_reply_choices',
      "Orca Cloud can't clear reply buttons on edit yet."
    )
  }
}

/** `slack find --search` with no place searches the Slack workspace of the conversation the run
 *  answers (its id starts with the workspace); elsewhere the bot names one. */
export function searchedWorkspace(key: { source: string; externalId: string } | undefined): string {
  const workspace = key?.source === 'slack' ? key.externalId.split(':')[0] : undefined
  if (!workspace) {
    throw new ConnectorActError(
      'connector_invalid_request',
      "Name the Slack workspace to search: `orca slack find --search '<words>' --workspace <name>` (`orca bot connectors` lists them)."
    )
  }
  return `slack:${workspace}:workspace`
}

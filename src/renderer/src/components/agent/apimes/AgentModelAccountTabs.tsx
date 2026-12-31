// APIMes fork layer (docs/apimes/FORK.md): a model menu group's account tabs, and what an empty one offers.
import { useEffect } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { ApimesModelSectionEmpty } from '@/components/native-chat/session/options/controls/apimes/ApimesModelSectionEmpty'
import { ApimesModelSectionTabs } from '@/components/native-chat/session/options/controls/apimes/ApimesModelSectionTabs'
import type { TuiAgent } from '#shared/agent-launch/catalog/tui-agent'
import type { AgentPickerEntry } from '#shared/agent-launch/picker/agent-launch-picker'
import type { FavoriteClient } from '#shared/apimes/apimes/apimes-model-favorites'
import { parseExecutionHostId } from '#shared/execution-host/execution-host'
import { MissingFavorites, useDesktopFavorites } from '../ModelFavorites'
import type { AgentModelAccounts } from './agent-model-accounts'

/** Reads one agent's favorites from its host for the menu around it. */
export function AgentModelFavoritesReader({
  entry,
  onRead
}: {
  entry: AgentPickerEntry
  onRead: (agent: TuiAgent, client: FavoriteClient | undefined) => void
}): null {
  const host = parseExecutionHostId(
    entry.rows[0]?.executionHostId ?? entry.draftTarget?.executionHostId
  )
  const client = useDesktopFavorites(
    entry.agent,
    host?.kind === 'runtime'
      ? { kind: 'environment', environmentId: host.environmentId }
      : undefined
  )
  useEffect(() => onRead(entry.agent, client), [entry.agent, client, onRead])
  return null
}

export function AgentModelAccountTabs({
  accounts
}: {
  accounts: AgentModelAccounts
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <ApimesModelSectionTabs
      active={accounts.active}
      frequentLabel={accounts.favorites ? t('apimes.modelPicker.frequent', 'Frequent') : undefined}
      onChange={accounts.onChange}
      agent={accounts.agent}
      apimesLabel={t('apimes.modelPicker.apimesGroup', 'APIMes')}
      ownLabel={t('apimes.modelPicker.ownAccount', 'Official account')}
    />
  )
}

export function AgentModelAccountNotes({
  accounts: { agent, active, favorites, missing, empty }
}: {
  accounts: AgentModelAccounts
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <MissingFavorites agent={agent} client={favorites} keys={missing} />
      {empty && !missing.length ? (
        <div className="py-2 text-center text-xs text-muted-foreground">
          {active === 'frequent' ? (
            t('apimes.modelPicker.frequentEmpty', 'Select a model or pin one to see it here.')
          ) : (
            <ApimesModelSectionEmpty section={active} agent={agent} />
          )}
        </div>
      ) : null}
    </>
  )
}

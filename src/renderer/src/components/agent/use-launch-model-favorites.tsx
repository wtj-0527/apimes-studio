import type { AgentLaunchSetupSearch } from './agent-picker-search-rows'
import { FavoriteRow, MissingFavorites, modelSource, useDesktopFavorites } from './ModelFavorites'
import {
  favoriteKey,
  frequentModels
} from '../../../../shared/apimes/apimes/apimes-model-favorites'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'

import { useRef } from 'react'
import { AgentPickerModelRow } from './AgentPickerModelRow'
import { piModelProviderDetail } from './agent-launch-model-label'
import { CommandGroup } from '@/components/ui/command'
import { useTranslate } from '@/i18n/use-translate'
import type { AgentPickerEdit } from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import type {
  AgentPickerEntry,
  AgentPickerDraft
} from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { useAgentLaunchSetupState } from './agent-launch-setup-state'
import {
  agentLaunchSetupModelFilter,
  type agentLaunchSetupModelRows
} from './agent-launch-setup-option-rows'
export function useLaunchModelFavorites(
  entry: AgentPickerEntry,
  state: ReturnType<typeof useAgentLaunchSetupState>,
  modelRows: ReturnType<typeof agentLaunchSetupModelRows>,
  modelQuery: string,
  browsing: boolean,
  pickModel: (edit: AgentPickerEdit) => boolean,
  select: boolean,
  search: AgentLaunchSetupSearch | undefined,
  takeEnterPick: () => boolean,
  updateModelQuery: (query: string) => void
) {
  const t = useTranslate()
  const { models, currentModel, modelInArguments, catalogPending } = state
  const pending = useRef<string | null>(null)
  const host = parseExecutionHostId(
    entry.rows[0]?.executionHostId ?? entry.draftTarget?.executionHostId
  )
  const favorites = useDesktopFavorites(
    entry.agent,
    host?.kind === 'runtime'
      ? { kind: 'environment', environmentId: host.environmentId }
      : undefined
  )
  const group = frequentModels(entry.agent, models, favorites?.state)
  const grouped = !modelQuery.trim() && group.rows.length > 0
  const renderModelRow = (model: (typeof modelRows.rows)[number]) => {
    const current =
      !browsing && (model.unlisted || (currentModel === model.id && !modelInArguments))
    const key = favoriteKey(entry.agent, model)
    const source = favorites ? modelSource(entry.agent, key) : undefined
    const duplicate = piModelProviderDetail(entry, model) ?? modelRows.details.get(model.id)
    const detail =
      [source, duplicate !== source ? duplicate : null].filter(Boolean).join(' · ') || undefined
    // cmdk would drop only its own item and leave the pin beside it.
    if (
      !search &&
      modelQuery &&
      !agentLaunchSetupModelFilter(
        model.id,
        modelQuery,
        detail ? [model.label, detail] : [model.label]
      )
    ) {
      return null
    }
    return (
      <FavoriteRow
        key={model.id}
        client={model.unlisted ? undefined : favorites}
        modelKey={key}
        frequent={grouped && group.keys.has(key)}
      >
        <AgentPickerModelRow
          value={model.id}
          label={model.label}
          detail={detail}
          legacy={Boolean(modelQuery.trim() && model.legacy)}
          current={current}
          disabled={state.modelDisabled}
          onSelect={() => {
            if (!browsing && model.unlisted) {
              return
            }
            if (!pickModel({ kind: 'choice', patch: { model: model.id } })) {
              return
            }
            if (!current && !model.unlisted) {
              if (select) {
                favorites?.edit('record', key)
              } else {
                pending.current = model.id
              }
            }
          }}
        />
      </FavoriteRow>
    )
  }

  const header = (
    <>
      {grouped ? (
        <CommandGroup heading={t('apimes.modelPicker.frequent', 'Frequent')}>
          {group.rows.map(renderModelRow)}
        </CommandGroup>
      ) : null}
      <MissingFavorites
        agent={entry.agent}
        client={favorites}
        keys={modelQuery.trim() || catalogPending ? [] : group.unavailable}
      />
    </>
  )
  const normal = (row: (typeof modelRows.rows)[number]) =>
    !grouped || !group.keys.has(favoriteKey(entry.agent, row))
  function launch(
    draft: AgentPickerDraft,
    onUse: (draft: AgentPickerDraft) => boolean | void | Promise<boolean>
  ) {
    const chosen = models.find(
      (model) => model.id === pending.current && model.id === draft.choices.model
    )
    const result = onUse(draft)
    if (chosen && favorites) {
      void Promise.resolve(result).then(
        (ok) => {
          if (ok !== false) {
            favorites.edit('record', favoriteKey(entry.agent, chosen))
          }
        },
        () => {}
      )
    }
    return result
  }
  const pickSearch = (setup: Parameters<AgentLaunchSetupSearch['onPick']>[0]) => {
    const close = takeEnterPick()
    if (!close) {
      updateModelQuery('')
    }
    const accepted = search?.onPick(setup, close)
    if (
      accepted !== false &&
      setup.entry.agent === entry.agent &&
      setup.model.id !== currentModel
    ) {
      favorites?.edit('record', favoriteKey(entry.agent, setup.model))
    }
  }
  return { pickSearch, favorites, renderModelRow, header, normal, launch }
}

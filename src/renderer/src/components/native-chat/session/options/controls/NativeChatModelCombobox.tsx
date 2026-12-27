import { useContext, useMemo, useRef, useState } from 'react'
import {
  ChatFavorites,
  FavoriteRow,
  MissingFavorites,
  modelSource
} from '@/components/agent/ModelFavorites'
import {
  favoriteKey,
  frequentModels,
  modelSearchPriority,
  type ModelTab
} from '../../../../../../../shared/apimes/apimes/apimes-model-favorites'

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList
} from '@/components/ui/command'
import { useTranslate } from '@/i18n/use-translate'
import type {
  SessionOptionsCliUpdate,
  SessionOptionSelectChoice
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { nativeChatSessionChoiceLabel } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { nativeChatModelDuplicateNameDetails } from '../../../../../../../shared/native-chat/input/session-options/native-chat-model-duplicate-names'
import {
  nativeChatModelSearchIndex,
  nativeChatModelSearchMatcher,
  nativeChatModelSearchText
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-model-search'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatSessionOptionWriteGroup } from './NativeChatSessionOptionWriteGroup'
import { modelPickerSections } from '../../../../../../../shared/agent-session/options/model-catalog/legacy-agent-models'
import { AgentPickerModelRow } from '../../../../agent/AgentPickerModelRow'
import { AgentPickerLegacyModelsToggle } from '../../../../agent/AgentPickerLegacyModelsToggle'
import { useLegacyModelsExpanded } from '../../../../agent/use-legacy-models-expanded'
import { useSetupModelHighlight } from '../../../../agent/use-setup-model-highlight'
import { isApimesForkActive } from '../../../../../../../shared/branding/apimes-fork-mode'
import {
  apimesModelInitialSection,
  apimesModelTabbed,
  apimesModelTabRows
} from './apimes/apimes-model-sections'
import { ApimesModelSectionTabs } from './apimes/ApimesModelSectionTabs'
import { ApimesModelSectionEmpty } from './apimes/ApimesModelSectionEmpty'
import {
  NativeChatModelCliUpdatePrompt,
  resolveModelCliUpdatePrompt
} from './NativeChatModelCliUpdatePrompt'

type NativeChatModelComboboxProps = {
  choices: readonly SessionOptionSelectChoice[]
  currentValue: string | undefined
  /** Choices stay listed and searchable, but cannot be picked. */
  readOnly: boolean
  readOnlyReason: string | null
  /** A write is in flight; the rows take no pick until it settles, and the search stays usable. */
  busy: boolean
  /** Called for every pick, the current model too; the caller decides whether it writes. The list stays as it is. */
  onSelect: (value: string) => void
  /** The chat host's own CLI, too old for models on Orca's list. */
  cliUpdate?: SessionOptionsCliUpdate
  /** Override search placeholder, e.g. "Search Claude models…" inside the many-harness switcher. */
  placeholder?: string
  /** APIMes: what the list says when it has no model at all (rather than none matching a search). */
  empty?: React.ReactNode
  /** APIMes: the chat's agent, whose name and icon head its own account's models. */
  agent?: string
}

export function NativeChatModelCombobox({
  choices,
  currentValue,
  readOnly,
  readOnlyReason,
  busy,
  onSelect,
  cliUpdate,
  placeholder,
  empty,
  agent
}: NativeChatModelComboboxProps): React.JSX.Element {
  const t = useTranslate()
  const favorites = useContext(ChatFavorites)
  const group = frequentModels(agent ?? '', choices, favorites?.state)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  // APIMes: APIMes's models and the agent's own account's, each on its own tab.
  // APIMes: an agent APIMes routes always shows both tabs; an empty one offers its sign-in.
  const tabbed = isApimesForkActive() && apimesModelTabbed(choices, agent)
  const [selected, setTab] = useState<ModelTab>()
  const tab =
    selected ??
    (group.rows.length ? 'frequent' : apimesModelInitialSection(choices, currentValue, agent))
  if (!selected && favorites && choices.length) {
    setTab(tab)
  }
  const tabChoices = tabbed ? apimesModelTabRows(choices, tab, agent) : choices
  const searchLabel =
    favorites && (!tabbed || tab === 'frequent')
      ? t('apimes.modelPicker.searchAll', 'Search all models…')
      : (placeholder ?? t('components.native-chat.composer.searchModels', 'Search models…'))
  const [legacyExpanded, toggleLegacy] = useLegacyModelsExpanded(
    choices.some((choice) => choice.value === currentValue && choice.legacy)
  )
  const matcher = useMemo(() => nativeChatModelSearchMatcher(query), [query])
  // A query of only "/" or "-" filters nothing, so it browses rather than revealing search-only rows.
  const searching = matcher !== null
  // Built on a list's first search and reused after; cmdk asks for every row on every keystroke.
  const searchTexts = searching
    ? nativeChatModelSearchIndex(choices, (choice) => nativeChatSessionChoiceLabel(choice, say))
    : null
  // Why not cmdk's scorer: it matches scattered letters and reorders the host's list.
  const modelChoiceFilter = (value: string, search: string, keywords?: string[]): number => {
    const matches = search === query ? matcher : nativeChatModelSearchMatcher(search)
    if (!matches) {
      return 1
    }
    const text = searchTexts?.get(value) ?? nativeChatModelSearchText([value, ...(keywords ?? [])])
    return matches(text) ? 1 : 0
  }
  // Rows that miss the search never render: cmdk drops only its own item, leaving the pin beside it.
  const matching = matcher
    ? tabChoices.filter((choice) => matcher(searchTexts?.get(choice.value) ?? ''))
    : tabChoices
  const showGroup = !!favorites && !searching && (!tabbed || tab === 'frequent')
  const onlyGroup = showGroup && tabbed
  const priority = new Set(group.rows.map((item) => item.value))
  const sections = modelPickerSections({
    models: onlyGroup
      ? []
      : favorites && searching
        ? [...matching].sort(
            (a, b) =>
              modelSearchPriority(b, query, priority) - modelSearchPriority(a, query, priority)
          )
        : matching.filter((choice) => !showGroup || !group.rows.includes(choice)),
    current: currentValue,
    query: searching ? query : '',
    expanded: legacyExpanded
  })
  const listedModelIds = useMemo(() => new Set(choices.map((choice) => choice.value)), [choices])
  // A model the CLI already lists is pickable, whatever the list says it needs.
  const promptMatch = useMemo(
    () => resolveModelCliUpdatePrompt(cliUpdate, listedModelIds, query),
    [cliUpdate, listedModelIds, query]
  )
  const duplicateDetails = nativeChatModelDuplicateNameDetails(
    [...(showGroup ? group.rows : []), ...sections.rows, ...(sections.legacy?.rows ?? [])],
    (choice) => nativeChatSessionChoiceLabel(choice, say)
  )
  const renderChoice = (choice: SessionOptionSelectChoice, frequent = false) => {
    const key = favoriteKey(agent ?? '', choice)
    const detail = duplicateDetails.get(choice.value)
    const source = favorites && agent ? modelSource(agent, key) : undefined
    const label = nativeChatSessionChoiceLabel(choice, say)
    const current = choice.value === currentValue
    return (
      <FavoriteRow
        key={choice.value}
        modelKey={key}
        client={choice.hidden ? undefined : favorites}
        frequent={frequent}
      >
        <AgentPickerModelRow
          value={choice.value}
          label={label}
          detail={
            [source, detail !== source ? detail : null].filter(Boolean).join(' · ') || undefined
          }
          legacy={Boolean(searching && choice.legacy)}
          current={current}
          disabled={readOnly}
          onSelect={() => {
            // Only the option descriptor knows whether the current model was explicitly selected.
            if (!busy && !readOnly) {
              onSelect(choice.value)
            }
          }}
        />
      </FavoriteRow>
    )
  }
  const start =
    currentValue !== undefined &&
    ((showGroup && group.rows.some((choice) => choice.value === currentValue)) ||
      sections.rows.some((choice) => choice.value === currentValue) ||
      sections.legacy?.rows.some((choice) => choice.value === currentValue))
      ? currentValue
      : undefined
  const highlight = useSetupModelHighlight(list, start, searching ? query : '', choices.length)
  return (
    <div className="contents" onKeyDown={highlight.endKey}>
      <Command
        ref={list}
        surface="inline"
        density="model"
        // The agent picker's flat surface, so this list matches every other agent's.
        data-agent-launch-setup=""
        label={searchLabel}
        filter={modelChoiceFilter}
        {...highlight.command}
        onKeyDown={highlight.onKeyDown}
      >
        <CommandInput
          ref={search}
          placeholder={searchLabel}
          value={query}
          onValueChange={setQuery}
        />
        {tabbed ? (
          <ApimesModelSectionTabs
            active={tab}
            frequentLabel={favorites ? t('apimes.modelPicker.frequent', 'Frequent') : undefined}
            onChange={(next) => {
              setQuery('')
              setTab(next)
            }}
            agent={agent}
            apimesLabel={t('apimes.modelPicker.apimesGroup', 'APIMes')}
            ownLabel={t('apimes.modelPicker.ownAccount', 'Official account')}
          />
        ) : null}
        {readOnly && readOnlyReason ? (
          <div className="px-3 py-1.5 text-xs text-muted-foreground">{readOnlyReason}</div>
        ) : null}
        <CommandList
          animateHeight
          className="max-h-[min(233px,60vh)] h-[min(var(--cmdk-list-height),233px,60vh)]"
          // cmdk rows override inherited aria-disabled, so announce pending writes on the list too.
          aria-busy={busy}
          // Keep focus in search; model changes can remove or disable the clicked option.
          onMouseDown={(event) => {
            event.preventDefault()
            search.current?.focus()
          }}
        >
          {cliUpdate && promptMatch ? (
            <NativeChatModelCliUpdatePrompt match={promptMatch} cliUpdate={cliUpdate} />
          ) : (
            <CommandEmpty>
              {onlyGroup && group.unavailable.length ? null : onlyGroup ? (
                t('apimes.modelPicker.frequentEmpty', 'Select a model or pin one to see it here.')
              ) : tabbed &&
                tab !== 'frequent' &&
                agent &&
                !searching &&
                sections.rows.length === 0 &&
                !sections.legacy?.rows.length ? (
                <ApimesModelSectionEmpty section={tab} agent={agent} />
              ) : empty && choices.length === 0 ? (
                empty
              ) : (
                t('components.native-chat.composer.noModelsMatch', 'No models match your search.')
              )}
            </CommandEmpty>
          )}
          <MissingFavorites
            agent={agent ?? ''}
            client={favorites}
            keys={showGroup ? group.unavailable : []}
          />
          <NativeChatSessionOptionWriteGroup busy={busy}>
            {showGroup && group.rows.length ? (
              <CommandGroup heading={t('apimes.modelPicker.frequent', 'Frequent')}>
                {group.rows.map((choice) => renderChoice(choice, true))}
              </CommandGroup>
            ) : null}
            <CommandGroup>
              {/* One keyed array, so a row moving between sections keeps its highlight. */}
              {[
                ...sections.rows.map((choice) => renderChoice(choice)),
                <AgentPickerLegacyModelsToggle
                  key="legacy-toggle"
                  total={sections.legacy?.count ?? 0}
                  expanded={legacyExpanded}
                  selection="palette"
                  onToggle={toggleLegacy}
                />,
                ...(sections.legacy?.rows ?? []).map((choice) => renderChoice(choice))
              ]}
            </CommandGroup>
          </NativeChatSessionOptionWriteGroup>
        </CommandList>
      </Command>
    </div>
  )
}

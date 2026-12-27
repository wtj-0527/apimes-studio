import {
  MobileFavoriteRow,
  MissingFavorites,
  modelSource
} from '../../../../components/ModelFavorites'
import {
  favoriteKey,
  frequentModels,
  modelSearchPriority,
  type FavoriteClient
} from '../../../../../../src/shared/apimes/apimes/apimes-model-favorites'
import { useMemo, useState } from 'react'
import { FlatList, Keyboard, StyleSheet, View } from 'react-native'
import { MobileSearchField } from '../../../../components/controls/MobileSearchField'
import { MobileNoMatchState } from '../../../../components/feedback/MobileStateView'
import { LIST_ROW_PADDING } from '../../../../components/list/ListGroup'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { radii, spacing } from '../../../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../../../theme/themed-styles'
import { useMobileColorScheme } from '../../../../theme/use-mobile-color-scheme'
import type {
  SessionOptionDescriptor,
  SessionOptionValue
} from '../../../../../../src/shared/native-chat/input/native-chat-session-options'
import { modelPickerSections } from '../../../../../../src/shared/agent-session/options/model-catalog/legacy-agent-models'
import { nativeChatSessionChoiceLabel } from '../../../../../../src/shared/native-chat/input/session-options/native-chat-session-option-labels'
import {
  nativeChatModelSearchIndex,
  nativeChatModelSearchMatcher
} from '../../../../../../src/shared/native-chat/input/session-options/native-chat-model-search'
import { mobileNativeChatSessionOptionSay } from './native-chat-session-option-copy'
import {
  browsedSelectItems,
  selectItemRow,
  selectListItemKey,
  SessionOptionCaption,
  type SelectListItem
} from './MobileNativeChatSessionOptionRows'
import { useMobileApimesModelTabs } from './use-mobile-apimes-model-tabs'
import { apimesModelTabbed } from '../../../../../../src/shared/apimes/apimes/apimes-model-sections'

// More than fits one sheet gets a search field; more than two sheets opens on it.
const SEARCH_FROM = 11
const FOCUS_FROM = 31

function browsableCount(model: SessionOptionDescriptor): number {
  return model.kind.type === 'select'
    ? model.kind.choices.filter((choice) => !choice.hidden).length
    : 0
}

/** An agent-picker model is one action row, not a list to search. APIMes: an APIMes-routed agent's
 *  models always open here, where their APIMes and own-account tabs are. */
export function modelListNeedsSearch(
  model: SessionOptionDescriptor | undefined,
  agent?: string
): boolean {
  if (model === undefined || model.action) {
    return false
  }
  const choices = model.kind.type === 'select' ? model.kind.choices : []
  return browsableCount(model) >= SEARCH_FROM || apimesModelTabbed(choices, agent)
}

/** The model page of a long catalog (an OpenRouter key lists hundreds): a pinned search over a virtualised list. */
export function MobileNativeChatModelSearchList({
  model: listed,
  favorites,
  agent,
  disabled,
  moreChoices,
  onSetOption
}: {
  favorites?: FavoriteClient
  model: SessionOptionDescriptor
  /** APIMes: the chat's agent, whose models split into APIMes's and its own tabs. */
  agent?: string
  disabled: boolean
  moreChoices: { shown: boolean; onToggle: () => void }
  onSetOption: (value: SessionOptionValue) => void
}): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  const colorScheme = useMobileColorScheme()
  const t = useMobileTranslation()
  const say = mobileNativeChatSessionOptionSay(t)
  // APIMes: the open tab's models; an empty tab says which sign-in brings them.
  const [query, setQuery] = useState('')
  const matches = useMemo(() => nativeChatModelSearchMatcher(query), [query])
  const group = frequentModels(
    agent ?? '',
    listed.kind.type === 'select' ? listed.kind.choices : [],
    favorites?.state
  )
  const modelTabs = useMobileApimesModelTabs(
    listed,
    agent,
    t,
    !!favorites,
    !!group.rows.length,
    !!matches,
    () => setQuery('')
  )
  const model = modelTabs.descriptor ?? listed
  const grouped = !!favorites && !matches && (!modelTabs.tabs || modelTabs.frequent)
  const missing = grouped ? group.unavailable : []
  // Decided on arrival, so a listing that grows mid-visit never raises the keyboard.
  const [autoFocus] = useState(() => !modelTabs.frequent && browsableCount(model) >= FOCUS_FROM)
  const choices = model.kind.type === 'select' ? model.kind.choices : []
  // A search lists every match, search-only and folded models included, as desktop does.
  let items: SelectListItem[]
  if (matches) {
    // Built on a list's first search and reused after, not on every keystroke.
    const texts = nativeChatModelSearchIndex(choices, (choice) =>
      nativeChatSessionChoiceLabel(choice, say, model.id)
    )
    const priority = new Set(group.rows.map((item) => item.value))
    items = modelPickerSections({
      models: choices.filter((choice) => matches(texts.get(choice.value) ?? '')),
      current: [
        model.fallbackModel,
        model.kind.type === 'select' ? model.kind.currentValue : undefined
      ],
      query
    }).rows
    if (favorites) {
      items.sort((a, b) =>
        typeof a === 'string' || typeof b === 'string'
          ? 0
          : modelSearchPriority(b, query, priority) - modelSearchPriority(a, query, priority)
      )
    }
  } else {
    items = modelTabs.frequent ? group.rows : browsedSelectItems(model, moreChoices)
    if (grouped && !modelTabs.tabs) {
      items = [
        ...group.rows,
        ...items.filter(
          (item) => typeof item === 'string' || !group.keys.has(favoriteKey(agent ?? '', item))
        )
      ]
    }
  }
  const pick = (value: SessionOptionValue): void => {
    Keyboard.dismiss()
    onSetOption(value)
  }
  const only = matches && items.length === 1 ? items[0] : undefined
  if (modelTabs.empty && !favorites) {
    return (
      <>
        {modelTabs.tabs}
        <SessionOptionCaption>{modelTabs.empty}</SessionOptionCaption>
      </>
    )
  }
  return (
    <>
      {modelTabs.tabs}
      <MobileSearchField
        value={query}
        onChangeText={setQuery}
        placeholder={
          favorites && !modelTabs.oneSource
            ? t('apimes.modelPicker.searchAll', 'Search all models…')
            : t('chat.sessionOptionPickers.searchModels', 'Search models')
        }
        autoFocus={autoFocus}
        returnKeyType="done"
        onSubmitEditing={() => {
          if (only && typeof only !== 'string' && !disabled && model.settable) {
            pick(only.value)
          }
        }}
        style={styles.search}
      />
      {items.length === 0 && !missing.length ? (
        modelTabs.empty ? (
          <SessionOptionCaption>{modelTabs.empty}</SessionOptionCaption>
        ) : modelTabs.frequent ? (
          <SessionOptionCaption>
            {t('apimes.modelPicker.frequentEmpty', 'Select a model or pin one to see it here.')}
          </SessionOptionCaption>
        ) : (
          <MobileNoMatchState
            message={t('chat.sessionOptionPickers.noModelsMatch', 'No models match “{{query}}”', {
              query: query.trim()
            })}
            onClear={() => setQuery('')}
          />
        )
      ) : (
        <FlatList
          // A search starts at its first match, wherever browsing had scrolled to.
          key={matches ? 'search' : 'browse'}
          data={items}
          extraData={`${colorScheme}:${Boolean(matches)}`}
          keyExtractor={selectListItemKey}
          // Rows are built as they scroll in, so a broad search over hundreds of models stays cheap.
          ListHeaderComponent={
            grouped && !modelTabs.tabs && group.rows.length ? (
              <SessionOptionCaption>
                {t('apimes.modelPicker.frequent', 'Frequent')}
              </SessionOptionCaption>
            ) : undefined
          }
          ListFooterComponent={
            <MissingFavorites agent={agent ?? ''} client={favorites} keys={missing} />
          }
          renderItem={({ item }) => {
            const key = typeof item === 'string' ? '' : favoriteKey(agent ?? '', item)
            const source = favorites && key && agent ? modelSource(agent, key) : undefined
            const row = selectItemRow(
              model,
              item,
              { disabled, onSetOption: pick, moreChoices, showLegacyTag: Boolean(matches), source },
              t
            )
            return favorites && typeof item !== 'string' && !item.hidden ? (
              <MobileFavoriteRow
                client={favorites}
                modelKey={key}
                frequent={grouped && group.keys.has(key)}
              >
                {row}
              </MobileFavoriteRow>
            ) : (
              row
            )
          }}
          ItemSeparatorComponent={RowSeparator}
          style={styles.group}
          initialNumToRender={16}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        />
      )}
    </>
  )
}

function RowSeparator(): React.JSX.Element {
  const styles = useThemedStyles(stylesSheet)
  return <View style={styles.separator} />
}

const stylesSheet = themedStyleSheet((colors) => ({
  search: {
    marginBottom: spacing.sm
  },
  // ListGroup's surface, as a list that scrolls under the pinned search and shrinks to few matches.
  group: {
    flexGrow: 0,
    flexShrink: 1,
    borderRadius: radii.surface,
    backgroundColor: colors.sheetGroup,
    overflow: 'hidden'
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: LIST_ROW_PADDING
  }
}))

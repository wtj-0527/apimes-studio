import type { ModelTab } from '../../../../../../src/shared/apimes/apimes/apimes-model-favorites'
// APIMes fork layer (docs/apimes/FORK.md): the phone's model page splits an APIMes-routed agent's models
// into the desktop's two tabs, APIMes and the agent's own (apimes-model-sections.ts). Both tabs show
// whether or not either account is signed in; an empty tab says which sign-in brings its models,
// done on the computer (王总 12-12).
import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { MobileSegmentedControl } from '../../../../components/controls/MobileSegmentedControl'
import type { Translate } from '../../../../i18n/mobile-i18n'
import { spacing } from '../../../../theme/mobile-theme'
import type { SessionOptionDescriptor } from '../../../../../../src/shared/native-chat/input/native-chat-session-options'
import { tuiAgentDisplayName } from '../../../../../../src/shared/agent-launch/catalog/tui-agent-display-names'
import {
  apimesModelInitialSection,
  apimesModelTabbed,
  apimesModelTabRows
} from '../../../../../../src/shared/apimes/apimes/apimes-model-sections'

export type MobileApimesModelTabs = {
  /** The tab strip, or null where the page keeps one list. */
  frequent?: boolean
  /** The open tab holds one source's models, and so does its search. */
  oneSource?: boolean
  tabs: React.ReactNode
  /** The model option with only the open tab's models. */
  descriptor: SessionOptionDescriptor | undefined
  /** What an open tab with no models says, else null. */
  empty: string | null
}

export function useMobileApimesModelTabs(
  model: SessionOptionDescriptor | undefined,
  agent: string | undefined,
  t: Translate,
  enabled: boolean,
  hasRows: boolean,
  searching: boolean,
  clear: () => void
): MobileApimesModelTabs {
  const choices = model?.kind.type === 'select' ? model.kind.choices : []
  const current = model?.kind.type === 'select' ? model.kind.currentValue : undefined
  const [selected, setTab] = useState<ModelTab>()
  const tab =
    selected ?? (hasRows ? 'frequent' : apimesModelInitialSection(choices, current, agent))
  if (!selected && enabled && choices.length) {
    setTab(tab)
  }
  if (!model || model.kind.type !== 'select' || !apimesModelTabbed(choices, agent)) {
    return { tabs: null, descriptor: model, empty: null }
  }
  const frequent = tab === 'frequent' && !searching
  const shown = apimesModelTabRows(choices, tab, agent)
  const name = (agent && tuiAgentDisplayName(agent)) || agent || ''
  const tabs = (
    <MobileSegmentedControl<ModelTab>
      segments={[
        ...(enabled
          ? [{ value: 'frequent' as const, label: t('apimes.modelPicker.frequent', 'Frequent') }]
          : []),
        { value: 'apimes', label: t('apimes.modelPicker.apimesGroup', 'APIMes') },
        { value: 'own', label: name }
      ]}
      selected={tab}
      onSelect={(next) => {
        clear()
        setTab(next)
      }}
      fill
      onSheet
      tabs
      testIDPrefix="apimes-model-section-"
      style={styles.tabs}
    />
  )
  const empty =
    frequent || (searching && enabled) || shown.length > 0
      ? null
      : tab === 'own'
        ? t(
            'apimes.modelPicker.ownSignedOut',
            'Sign in to {{agent}} on the computer to use its own models.',
            { agent: name }
          )
        : t(
            'apimes.modelPicker.apimesSignedOut',
            "Sign in to APIMes on the computer, with a Token Plan, to use APIMes's models."
          )
  return {
    frequent,
    oneSource: tab !== 'frequent',
    tabs,
    descriptor: { ...model, kind: { ...model.kind, choices: shown } },
    empty
  }
}

const styles = StyleSheet.create({
  tabs: {
    marginBottom: spacing.sm
  }
})

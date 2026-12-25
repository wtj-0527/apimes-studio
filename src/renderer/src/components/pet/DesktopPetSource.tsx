import { useNativeChatStoreAppearanceStyle } from '@/components/native-chat/appearance/use-native-chat-store-appearance-style'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { BUNDLED_PETS } from './pet-models'
import { customPetLabel } from './pet-import-failure-text'
import type { PetCommand, PetState } from '../../../../shared/pets/desktop-pet'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { usePetUrl } from './usePetUrl'
import { APIMES_PET_SPRITE } from './apimes-bundled-pets'
import { useAppStoreFields, useAppStoreKey } from '@/store/use-app-store-keys'
import { getAgentStatusEpochNow } from '@/lib/agent-status/evidence/agent-status-epoch-clock'
import {
  AGENT_STATUS_STALE_AFTER_MS,
  isAgentStatusFresh
} from '../../../../shared/agent-status/contracts/agent-status-freshness'
import { usePetAnimationName } from './usePetAnimationName'
import { desktopPicture } from './desktop-picture'
import { savePosition, readPosition } from './desktop-position'
import { useEffect, useState } from 'react'
import { importPet } from './import-pet'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { replyToPet, usePetChat } from './pet-chat-source'
import { chatLabels } from './pet-chat-labels'
const chatSetting = 'desktop-pet-chat-enabled'
export function DesktopPetSource(): null {
  const t = useTranslate()
  const language = useUiLanguageRevision()
  const [enabled, setEnabled] = useState(() => localStorage.getItem(chatSetting) !== 'false')
  const [watch, setWatch] = useState<string>()
  const appearance = useNativeChatStoreAppearanceStyle(340, enabled)
  const chat = usePetChat(enabled, t, language, watch)
  const size = useAppStoreKey('petSize')
  const custom = useAppStoreKey('customPets')
  const { url, sprite, detected } = usePetUrl()
  const reduced = usePrefersReducedMotion()
  const [interaction, setInteraction] = useState<PetCommand>('idle')
  const direction =
    interaction === 'left' ? 'running-left' : interaction === 'right' ? 'running-right' : null
  const animation = usePetAnimationName(
    !!direction || interaction === 'drag',
    direction,
    interaction === 'hover',
    sprite === APIMES_PET_SPRITE
  )
  const waiting = useAppStoreFields(['agentStatusByPaneKey', 'agentStatusEpoch'], (s) => {
    const now = getAgentStatusEpochNow(s.agentStatusEpoch)
    let result
    for (const entry of s.agentStatusByPaneKey.values()) {
      if (
        (entry.state === 'waiting' || entry.state === 'blocked') &&
        entry.worktreeId &&
        isAgentStatusFresh(entry, now, AGENT_STATUS_STALE_AFTER_MS) &&
        (!result || entry.stateStartedAt < result.stateStartedAt)
      ) {
        result = entry
      }
    }
    return result
  })
  useEffect(
    () => () => {
      window.api.pet.desktopState(null)
    },
    []
  )
  useEffect(() => {
    const models = [...BUNDLED_PETS.map((p) => p.label), ...custom.map((p) => customPetLabel(p, t))]
    const target: PetState['target'] = waiting?.worktreeId
      ? { worktreeId: waiting.worktreeId, paneKey: waiting.paneKey, since: waiting.stateStartedAt }
      : null
    window.api.pet.desktopState({
      size,
      animation,
      chat: chat && {
        ...chat,
        typography: {
          '--chat-font-size': appearance['--chat-font-size'],
          '--chat-ui-font-size': appearance['--chat-ui-font-size'],
          '--chat-code-font-size': appearance['--chat-code-font-size'],
          '--chat-line-height': appearance['--chat-line-height'],
          '--chat-prose-line-height': appearance['--chat-prose-line-height']
        }
      },
      reduced,
      models,
      target,
      position: readPosition(),
      labels: {
        chat: chatLabels(t).toggle,
        choose: t('auto.components.status.bar.PetStatusSegment.0608ad02a2', 'Choose pet'),
        upload: t('auto.components.status.bar.PetStatusSegment.59b5955621', 'Upload your own…'),
        bundle: t(
          'auto.components.status.bar.PetStatusSegment.ed176ad68f',
          'Import .codex-pet bundle…'
        ),
        back: t('pet.back', 'Return to window'),
        hide: t('auto.components.status.bar.PetStatusSegment.1fbc51cc77', 'Hide pet'),
        settings: t('auto.components.status.bar.PetStatusSegment.cd8c6c654c', 'Pet settings…'),
        size: t('auto.components.status.bar.PetStatusSegment.2f7bbaa457', 'Size')
      }
    })
  }, [animation, appearance, chat, size, reduced, waiting, custom, t, language])
  useEffect(() => {
    let active = true
    void desktopPicture(url, sprite, detected)
      .then((value) => {
        if (active) {
          window.api.pet.desktopPicture(value)
        }
      })
      .catch(console.error)
    return () => {
      active = false
    }
  }, [url, sprite, detected])
  useEffect(
    () =>
      window.api.pet.onDesktopCommand((action) => {
        if (action === 'back') {
          void appStoreActions.updateSettings({ desktopPet: false })
        } else if (action === 'hide') {
          appStoreActions.setPetVisible(false)
        } else if (action === 'upload' || action === 'bundle') {
          void importPet(action, t, true)
        } else if (action === 'settings') {
          appStoreActions.openSettingsTarget({
            pane: 'experimental',
            repoId: null,
            sectionId: 'experimental-pet'
          })
          appStoreActions.openSettingsPage()
        } else if (typeof action === 'string') {
          setInteraction(action)
        } else if ('watch' in action) {
          setWatch(action.watch)
        } else if ('reply' in action) {
          void replyToPet(action)
        } else if ('chatEnabled' in action) {
          setEnabled(action.chatEnabled)
          localStorage.setItem(chatSetting, String(action.chatEnabled))
        } else if ('position' in action) {
          savePosition(action.position)
        } else if ('size' in action) {
          appStoreActions.setPetSize(action.size)
        } else {
          const model = [...BUNDLED_PETS, ...custom][action.model]
          if (model) {
            appStoreActions.setPetId(model.id)
          }
        }
      }),
    [custom, t]
  )
  return null
}

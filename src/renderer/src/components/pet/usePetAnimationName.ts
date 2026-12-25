import { useMemo } from 'react'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { getAgentStatusEpochNow } from '@/lib/agent-status/evidence/agent-status-epoch-clock'
import { AGENT_STATUS_STALE_AFTER_MS } from '../../../../shared/agent-status/contracts/agent-status-freshness'
import {
  createPetBaseAnimationSelector,
  type PetAgentBaseAnimationInput,
  resolvePetAnimationName,
  type PetAnimationName,
  type PetDragAnimation
} from './pet-agent-state'
export function usePetAnimationName(
  dragging: boolean,
  dragAnimation: PetDragAnimation,
  hovering: boolean,
  animatedBundle: boolean,
  entries: PetAgentBaseAnimationInput['entries']
): PetAnimationName {
  const selectBaseAnimation = useMemo(
    () =>
      createPetBaseAnimationSelector(
        getAgentStatusEpochNow,
        AGENT_STATUS_STALE_AFTER_MS,
        animatedBundle
      ),
    [animatedBundle]
  )
  const statuses = useMemo(
    () => new Map(Array.from(entries, (entry) => [entry.paneKey, entry])),
    [entries]
  )
  const baseAnimation = useAppStoreFields(
    ['acknowledgedAgentsByPaneKey', 'agentStatusEpoch'],
    ({ acknowledgedAgentsByPaneKey, agentStatusEpoch }) =>
      selectBaseAnimation({
        agentStatusByPaneKey: statuses,
        acknowledgedAgentsByPaneKey,
        agentStatusEpoch
      })
  )
  if (animatedBundle && baseAnimation === 'idle') {
    if (dragging && !dragAnimation) {
      return 'jumping'
    }
    if (hovering && !dragging) {
      return 'waving'
    }
  }
  return resolvePetAnimationName(baseAnimation, {
    dragging,
    dragAnimation,
    hovering: hovering && !animatedBundle
  })
}

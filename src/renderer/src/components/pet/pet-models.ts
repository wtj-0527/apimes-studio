import claudeUrl from '../../../../../resources/claude.webp?url'
import opencodeUrl from '../../../../../resources/opencode.webp?url'
import gremlinUrl from '../../../../../resources/gremlin.webp?url'
import { translate } from '@/i18n/i18n'
import {
  DEFAULT_PET_ID,
  GREMLIN_PET_ID,
  OPENCODE_PET_ID,
  isBundledPetId,
  type BundledPetId
} from './pet-model-ids'
import { apimesBundledPet } from './apimes-bundled-pets'

export { DEFAULT_PET_ID, GREMLIN_PET_ID, OPENCODE_PET_ID, isBundledPetId, type BundledPetId }

export type BundledPet = {
  id: BundledPetId
  label: string
  url: string
}

export const BUNDLED_PETS: readonly BundledPet[] = [
  {
    id: DEFAULT_PET_ID,
    get label() {
      return (
        apimesBundledPet(DEFAULT_PET_ID)?.label ??
        translate('auto.components.pet.pet.models.2528586aa7', 'Claudino')
      )
    },
    get url() {
      return apimesBundledPet(DEFAULT_PET_ID)?.url ?? claudeUrl
    }
  },
  {
    id: OPENCODE_PET_ID,
    get label() {
      return (
        apimesBundledPet(OPENCODE_PET_ID)?.label ??
        translate('auto.components.pet.pet.models.a84d5677ff', 'OpenCode')
      )
    },
    get url() {
      return apimesBundledPet(OPENCODE_PET_ID)?.url ?? opencodeUrl
    }
  },
  {
    id: GREMLIN_PET_ID,
    get label() {
      return (
        apimesBundledPet(GREMLIN_PET_ID)?.label ??
        translate('auto.components.pet.pet.models.7433516faf', 'Gremlin')
      )
    },
    get url() {
      return apimesBundledPet(GREMLIN_PET_ID)?.url ?? gremlinUrl
    }
  }
] as const

export const BUNDLED_PET: BundledPet = BUNDLED_PETS[0]

export function findBundledPet(id: string | undefined): BundledPet | undefined {
  return BUNDLED_PETS.find((s) => s.id === id)
}

// APIMes fork layer: APIMes Studio's own three bundled pets replace Orca's (Claudino, OpenCode,
// Gremlin). They keep upstream's ids, so a pet picked before stays picked; only the picture and
// the name change. The art is drawn by docs/apimes/pets/.
import {
  CODEX_PET_ANIMATIONS,
  CODEX_PET_DEFAULT_ANIMATION,
  CODEX_PET_DEFAULT_COLUMNS,
  CODEX_PET_DEFAULT_FPS,
  CODEX_PET_FRAME,
  type CustomPetSprite
} from '../../../../shared/pets/codex-pet-sprite-defaults'
import momoUrl from '../../../../../resources/apimes-pets/apimes-momo.webp?url'
import lumiUrl from '../../../../../resources/apimes-pets/apimes-lumi.webp?url'
import hexoUrl from '../../../../../resources/apimes-pets/apimes-hexo.webp?url'
import { translate } from '@/i18n/i18n'
import { isApimesForkActive } from '../../../../shared/branding/apimes-fork-mode'
import { DEFAULT_PET_ID, GREMLIN_PET_ID, OPENCODE_PET_ID, type BundledPetId } from './pet-model-ids'

const APIMES_PETS: Record<BundledPetId, { label: () => string; url: string }> = {
  // Momo, the APIMes cat, is the default pet.
  [DEFAULT_PET_ID]: { label: () => translate('apimes.pets.momo', 'Momo'), url: momoUrl },
  [OPENCODE_PET_ID]: { label: () => translate('apimes.pets.lumi', 'Lumi'), url: lumiUrl },
  [GREMLIN_PET_ID]: { label: () => translate('apimes.pets.hexo', 'Hexo'), url: hexoUrl }
}

/** The APIMes pet shown for an upstream bundled id, or null upstream. */
export function apimesBundledPet(id: BundledPetId): { label: string; url: string } | null {
  if (!isApimesForkActive()) {
    return null
  }
  const pet = APIMES_PETS[id]
  return { label: pet.label(), url: pet.url }
}

const rows = Object.keys(CODEX_PET_ANIMATIONS).length
export const APIMES_PET_SPRITE: CustomPetSprite = {
  frameWidth: CODEX_PET_FRAME.width,
  frameHeight: CODEX_PET_FRAME.height,
  columns: CODEX_PET_DEFAULT_COLUMNS,
  rows,
  sheetWidth: CODEX_PET_DEFAULT_COLUMNS * CODEX_PET_FRAME.width,
  sheetHeight: rows * CODEX_PET_FRAME.height,
  fps: CODEX_PET_DEFAULT_FPS,
  defaultAnimation: CODEX_PET_DEFAULT_ANIMATION,
  animations: CODEX_PET_ANIMATIONS
}

export function bundledPetSprite(url: string): CustomPetSprite | null {
  return url === momoUrl || url === lumiUrl || url === hexoUrl ? APIMES_PET_SPRITE : null
}

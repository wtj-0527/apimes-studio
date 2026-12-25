import { toast } from 'sonner'
import { appStoreActions } from '@/store/actions'
import type { Translate } from '@/i18n/use-translate'
import { isPetImportFailure } from '../../../../shared/pets/pet-import-failure-copy'
import { petImportFailureText } from './pet-import-failure-text'

export async function importPet(
  kind: 'upload' | 'bundle',
  t: Translate,
  visible: boolean
): Promise<void> {
  const bundle = kind === 'bundle'
  const pick = bundle ? window.api?.pet?.importPetBundle : window.api?.pet?.import
  if (!pick) {
    toast.error(
      bundle
        ? t(
            'auto.components.status.bar.PetStatusSegment.2021d4f6db',
            'Pet bundle import needs a full app restart (not just reload).'
          )
        : t(
            'auto.components.status.bar.PetStatusSegment.e6234bcc17',
            'Custom pet upload needs a full app restart (not just reload).'
          )
    )
    return
  }
  try {
    const model = await pick()
    if (!model) {
      return
    }
    if (isPetImportFailure(model)) {
      toast.error(petImportFailureText(model))
      return
    }
    appStoreActions.addCustomPet(model)
    if (!visible) {
      appStoreActions.setPetVisible(true)
    }
    appStoreActions.setPetId(model.id)
  } catch (error) {
    toast.error(
      error instanceof Error
        ? error.message
        : bundle
          ? t(
              'auto.components.status.bar.PetStatusSegment.cef0ab4636',
              'Failed to import pet bundle'
            )
          : t('auto.components.status.bar.PetStatusSegment.f395c9a685', 'Failed to import file')
    )
  }
}

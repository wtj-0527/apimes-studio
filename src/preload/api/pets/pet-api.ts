import type { CustomPet } from '../../../shared/pets/pet-types'
import type { PetImportFailure } from '../../../shared/pets/pet-import-failure-copy'

import type { PetState, PetCommand, PetPicture } from '../../../shared/pets/desktop-pet'
export type PetApi = {
  replyResult: (id: string, result: 'sent' | 'failed' | 'unavailable' | 'unconfirmed') => void
  desktopSupported: boolean
  desktopState: (state: PetState | null) => void
  desktopPicture: (picture: PetPicture) => void
  onDesktopCommand: (callback: (value: PetCommand) => void) => () => void
  import: () => Promise<CustomPet | PetImportFailure | null>
  importPetBundle: () => Promise<CustomPet | PetImportFailure | null>
  read: (id: string, fileName: string, kind?: 'image' | 'bundle') => Promise<ArrayBuffer | null>
  delete: (id: string, fileName: string, kind?: 'image' | 'bundle') => Promise<void>
}

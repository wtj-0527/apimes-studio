import { ipcRenderer } from 'electron'
import type { CustomPet } from '../../../shared/pets/pet-types'
import type { PetImportFailure } from '../../../shared/pets/pet-import-failure-copy'
import type { PreloadApi } from '../../api-types'

import { desktopPetSupported, type PetCommand } from '../../../shared/pets/desktop-pet'
export const petApi = {
  replyResult: (id, result) => ipcRenderer.send('pet:result', id, result),
  desktopSupported: desktopPetSupported(process.platform),
  desktopState: (state) => ipcRenderer.send('pet:state', state),
  desktopPicture: (picture) => ipcRenderer.send('pet:picture', picture),
  onDesktopCommand: (callback) => {
    const listener = (_: Electron.IpcRendererEvent, value: PetCommand): void => callback(value)
    ipcRenderer.on('pet:command', listener)
    return () => ipcRenderer.removeListener('pet:command', listener)
  },
  import: (): Promise<CustomPet | PetImportFailure | null> => ipcRenderer.invoke('pet:import'),
  importPetBundle: (): Promise<CustomPet | PetImportFailure | null> =>
    ipcRenderer.invoke('pet:importPetBundle'),
  read: (id: string, fileName: string, kind?: 'image' | 'bundle'): Promise<ArrayBuffer | null> =>
    ipcRenderer.invoke('pet:read', id, fileName, kind),
  delete: (id: string, fileName: string, kind?: 'image' | 'bundle'): Promise<void> =>
    ipcRenderer.invoke('pet:delete', id, fileName, kind)
} satisfies PreloadApi['pet']

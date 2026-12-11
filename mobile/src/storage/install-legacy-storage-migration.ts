// Imported first by the app entry (index.js): the move must be in place before any module's
// first storage call, and an entry's own body runs only after all its imports.
import { isMesForkActive } from '../../../src/shared/branding/mes-fork-mode'
import { installLegacyStorageMigration } from './legacy-storage-migration'

if (isMesForkActive()) {
  installLegacyStorageMigration()
}

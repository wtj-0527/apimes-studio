import { app } from 'electron'
import { MES_CLOUD } from '../../shared/branding/mes-cloud'

/** Mes ships no release feed yet: behave like an unpackaged build instead of following Orca's releases. */
export function mesUpdatesAvailable(): boolean {
  return app.isPackaged && MES_CLOUD.updateFeedUrl !== null
}

export function mesUpdateFeedUrl(): string {
  if (!MES_CLOUD.updateFeedUrl) {
    throw new Error('Mes has no update feed configured.')
  }
  return MES_CLOUD.updateFeedUrl
}

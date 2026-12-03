import { app } from 'electron'
import { mesCloud } from '../../shared/branding/mes-cloud'

/** Mes ships no release feed yet: behave like an unpackaged build instead of following Orca's releases. */
export function mesUpdatesAvailable(): boolean {
  return app.isPackaged && mesCloud().updateFeedUrl !== null
}

export function mesUpdateFeedUrl(): string {
  const url = mesCloud().updateFeedUrl
  if (!url) {
    throw new Error('APIMes Studio has no update feed configured.')
  }
  return url
}

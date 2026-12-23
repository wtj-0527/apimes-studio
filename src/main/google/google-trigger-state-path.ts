import { dirname, join } from 'node:path'
import { getDataFile } from '../persistence/loading-store/user-data-path'

export const googleTriggerStatePath = (): string =>
  join(dirname(getDataFile()), 'apimes-studio-google-triggers.json')

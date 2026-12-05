import { join } from 'node:path'
import { hashOrcadLauncher } from '../../../shared/remote-runtime/orcad-distribution/orcad-build-identity'
import { APIMES_DAEMON_LAUNCHER_FILENAME } from '../../../shared/remote-runtime/orcad-distribution/orcad-artifacts'

export function computeLocalOrcadBuildHash(localOrcadDir: string): string {
  return hashOrcadLauncher(join(localOrcadDir, APIMES_DAEMON_LAUNCHER_FILENAME))
}

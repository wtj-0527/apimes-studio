import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { getRuntimePathBasename } from '../../../../src/shared/file-access/cross-platform-path'
export function safeStageBasename(relativePath: string): string {
  const basename = getRuntimePathBasename(relativePath)
  if (
    !basename ||
    basename === '.' ||
    basename === '..' ||
    basename.includes('/') ||
    basename.includes('\\') ||
    basename.includes('\0')
  ) {
    throw new BridgeNativeVerbRefusedError('native_verb_params', 'invalid file name')
  }
  return basename
}

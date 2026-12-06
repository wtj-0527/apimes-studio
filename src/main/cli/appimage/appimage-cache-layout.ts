import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isAppImageCacheKey } from '../../../shared/desktop-distribution/appimage/appimage-cache-identity'
import { linuxCliCommandName } from '../packaged-assets/bundled-cli-launcher-path'

export function resolveCachedAppImagePayloadRoot(
  cacheRootPath: string,
  candidatePath: string,
  launcherName = linuxCliCommandName()
): string | null {
  if (!isAbsolute(candidatePath)) {
    return null
  }
  const resolvedCacheRoot = resolve(cacheRootPath)
  const segments = relative(resolvedCacheRoot, resolve(candidatePath)).split(sep)
  const [namespaceKey, generationKey, resources, bin, candidateLauncherName] = segments
  if (
    segments.length !== 5 ||
    !namespaceKey ||
    !generationKey ||
    !isAppImageCacheKey(namespaceKey) ||
    !isAppImageCacheKey(generationKey) ||
    resources !== 'resources' ||
    bin !== 'bin' ||
    candidateLauncherName !== launcherName
  ) {
    return null
  }
  return join(resolvedCacheRoot, namespaceKey, generationKey)
}

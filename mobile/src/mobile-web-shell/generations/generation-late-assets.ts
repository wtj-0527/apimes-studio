import {
  shellDownloadedAssets,
  type MobileWebBundleAssetRead
} from '../../transport/web-bundle/mobile-web-bundle-reply-schemas'
import { requireStorablePath } from './generation-asset-path'
import { joinUri } from './generation-cache-uri'
import { KEPT_DIRECTORY_NAME } from './generation-kept-assets'
import { assetsOnDisk } from './generation-manifest-read'
import type { ActiveGeneration, GenerationStore } from './generation-store'
import type { GenerationFileSystem } from './generation-store-file-system'

// Never a build id, so the next download's cleanup of kept builds also clears one a kill left behind.
const ARRIVING_FILE_NAME = 'arriving'

// The active build's late files that are not on disk yet; the page draws without them until they land.
async function missingLateAssets(
  fs: GenerationFileSystem,
  active: ActiveGeneration
): Promise<MobileWebBundleAssetRead[]> {
  const late = shellDownloadedAssets(active.manifest).filter((asset) => asset.late === true)
  const present = new Set(await assetsOnDisk(fs, active.directory, late))
  return late.filter((asset) => !present.has(asset))
}

// A page may be reading this tree, so a verified file appears in it whole or not at all.
async function addLateAsset(
  fs: GenerationFileSystem,
  hostRoot: string,
  active: ActiveGeneration,
  asset: MobileWebBundleAssetRead,
  bytes: Uint8Array
): Promise<void> {
  const target = joinUri(active.directory, requireStorablePath(asset.path))
  if ((await fs.fileSize(target)) === asset.byteLength) {
    return
  }
  const arriving = joinUri(hostRoot, KEPT_DIRECTORY_NAME, ARRIVING_FILE_NAME)
  await fs.writeBytes(arriving, bytes)
  // A move needs an absent destination; what is there has the wrong length.
  await fs.delete(target)
  await fs.moveFile(arriving, target)
}

// Both look the active build up again in the store's queue, so neither touches one that was replaced meanwhile.
export function lateAssetMethods(store: {
  fs: GenerationFileSystem
  serialize: <T>(operation: () => Promise<T>) => Promise<T>
  hostRoot: (hostKey: string) => string
  readActive: (hostKey: string) => Promise<ActiveGeneration | null>
}): Pick<GenerationStore, 'missingLateAssets' | 'addLateAsset'> {
  const { fs, serialize, hostRoot, readActive } = store
  return {
    missingLateAssets: (hostKey, buildId) =>
      serialize(async () => {
        const active = await readActive(hostKey)
        return active?.buildId === buildId ? missingLateAssets(fs, active) : []
      }),
    addLateAsset: (hostKey, buildId, asset, bytes) =>
      serialize(async () => {
        const active = await readActive(hostKey)
        if (active?.buildId === buildId) {
          await addLateAsset(fs, hostRoot(hostKey), active, asset, bytes)
        }
      })
  }
}

// APIMes fork layer: SHA-256 of this app's code archive (resources/app.asar), sent with the heartbeat
// so APIMes can tell an official build from a modified one: each release publishes the hashes of
// its archives (config/scripts/release/apimes/asar-integrity.cjs). Read once per launch, in the
// background, through the unpatched fs (Electron's fs would open the archive as a folder).
import { createHash } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { open as openNative } from '../../filesystem/asar-transparent-fs'

/** Hex SHA-256 of the file, or null when it cannot be read. */
export async function sha256OfFile(path: string): Promise<string | null> {
  let handle: FileHandle | null = null
  try {
    handle = await openNative(path, 'r')
    const hash = createHash('sha256')
    for await (const chunk of handle.createReadStream()) {
      hash.update(chunk)
    }
    return hash.digest('hex')
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

let buildHash: Promise<string | null> | null = null

/** This packaged app's app.asar hash (null in development or when unreadable). */
export function apimesBuildHash(
  resourcesPath: string = process.resourcesPath
): Promise<string | null> {
  buildHash ??= sha256OfFile(join(resourcesPath, 'app.asar'))
  return buildHash
}

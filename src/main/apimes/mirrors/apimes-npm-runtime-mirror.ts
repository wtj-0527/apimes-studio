import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
// APIMes fork layer: Studio's own agent CLIs (managed runtimes) download from GitHub releases or
// the vendors' CDNs, which crawl, break off or rate-limit (GitHub: 60 anonymous lookups an hour
// per IP) from China. While Settings → General → Domestic mirrors is on (the default), they come
// from npmmirror instead: Codex, Copilot, Claude and Grok publish the same native builds on npm.
// The official source stays the fallback whenever the mirror lookup fails.
import { readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { getMainHttpClient } from '../../network/http-client'
import { runtimeDownloadBytes } from '../../node-runtime/runtime-download-size'
import type { ManagedRuntimePin } from '../../node-runtime/managed-runtime-release'

export const APIMES_NPM_MIRROR_REGISTRY = 'https://registry.npmmirror.com'
export const NPM_OFFICIAL_REGISTRY = 'https://registry.npmjs.org'

let mirrorOn = true

/** Follows the Domestic mirrors setting (on by default, set from the store at startup). */
export function setApimesNpmRuntimeMirror(on: boolean): void {
  mirrorOn = on
}

export function apimesNpmRuntimeMirrorOn(): boolean {
  return mirrorOn
}

/** Registries to read npm metadata from, mirror first while the setting is on. */
export function apimesNpmRegistries(): readonly string[] {
  return mirrorOn ? [APIMES_NPM_MIRROR_REGISTRY, NPM_OFFICIAL_REGISTRY] : [NPM_OFFICIAL_REGISTRY]
}

const versionSchema = lazyZodSchema(() =>
  z.object({ version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/) })
)
const buildSchema = lazyZodSchema(() =>
  z.object({
    version: z.string(),
    dist: z.object({ tarball: z.string().url(), integrity: z.string().startsWith('sha512-') })
  })
)

const encodePackage = (pkg: string): string => pkg.replace('/', '%2f')

async function registryJson(url: string, label: string, signal?: AbortSignal): Promise<unknown> {
  const response = await getMainHttpClient().fetch(url, {
    headers: { Accept: 'application/json' },
    signal
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`${label} release lookup failed (${response.status})`)
  }
  return response.json()
}

/** `<registry>/<pkg>/<tag>`'s version (a dist-tag such as `latest`, or a version). */
export async function npmPackageVersion(
  registry: string,
  pkg: string,
  tag: string,
  label: string,
  signal?: AbortSignal
): Promise<string> {
  const url = `${registry}/${encodePackage(pkg)}/${encodeURIComponent(tag)}`
  return versionSchema.parse(await registryJson(url, label, signal)).version
}

/** npm's `sha512-<base64>` integrity as hex; null for anything that is not one sha512. */
export function npmSha512Hex(integrity: string): string | null {
  const hex = Buffer.from(integrity.slice('sha512-'.length), 'base64').toString('hex')
  return integrity.startsWith('sha512-') && hex.length === 128 ? hex : null
}

export type NpmNativeBuild = {
  label: string
  /** The package whose dist-tag names the version, e.g. `@openai/codex`. */
  pkg: string
  /** The dist-tag (default `latest`); a function when it is read per lookup (Claude's channel). */
  tag?: string | (() => Promise<string>)
  /** The package (and version) holding this host's build, e.g. `@openai/codex@1.2.3-linux-x64`. */
  build: (version: string) => { pkg: string; version: string }
  /** Commands in the unpacked folder once `unpackApimesNpmPackage` moved the package's files up. */
  executables: readonly string[]
}

/** The pin for this host's native build as published on `registry`. */
export async function npmNativeBuildPin(
  registry: string,
  spec: NpmNativeBuild,
  signal?: AbortSignal
): Promise<ManagedRuntimePin> {
  const tag =
    typeof spec.tag === 'function'
      ? await waitForPromiseWithSignal(spec.tag(), signal)
      : (spec.tag ?? 'latest')
  signal?.throwIfAborted()
  const version = await npmPackageVersion(registry, spec.pkg, tag, spec.label, signal)
  const target = spec.build(version)
  const build = buildSchema.parse(
    await registryJson(
      `${registry}/${encodePackage(target.pkg)}/${encodeURIComponent(target.version)}`,
      spec.label,
      signal
    )
  )
  const sha512 = npmSha512Hex(build.dist.integrity)
  // The tarball must come from the registry that vouched for it.
  if (
    build.version !== target.version ||
    !sha512 ||
    !build.dist.tarball.startsWith(`${registry}/`)
  ) {
    throw new Error(`${spec.label} ${version} has no matching build in ${target.pkg}`)
  }
  return {
    version,
    url: build.dist.tarball,
    archiveSha512: sha512,
    archiveBytes: await runtimeDownloadBytes(build.dist.tarball, spec.label, signal),
    format: 'tar.gz',
    executables: spec.executables
  }
}

/** With the mirror on, the npm mirror's pin, else (or when it fails) the official lookup's. */
export function apimesMirrorFirst(
  spec: NpmNativeBuild | null,
  official: (signal?: AbortSignal) => Promise<ManagedRuntimePin | null>
): (signal?: AbortSignal) => Promise<ManagedRuntimePin | null> {
  return async (signal) => {
    if (spec && mirrorOn) {
      try {
        return await npmNativeBuildPin(APIMES_NPM_MIRROR_REGISTRY, spec, signal)
      } catch (error) {
        signal?.throwIfAborted()
        console.warn(
          `[apimes] ${spec.label} mirror lookup failed; using the official source:`,
          error
        )
      }
    }
    return official(signal)
  }
}

/**
 * An npm tarball unpacks under `package/` (Codex's builds a level further, `package/vendor/<target>/`).
 * Moves those files up to the folder's top, where the official archives put them; no-op for a
 * release that came from the official source.
 */
export async function unpackApimesNpmPackage(folder: string, inner = ''): Promise<void> {
  const packageDir = join(folder, 'package')
  let names: string[]
  const from = join(packageDir, inner)
  try {
    names = await readdir(from)
  } catch {
    return
  }
  for (const name of names) {
    await rm(join(folder, name), { recursive: true, force: true })
    await rename(join(from, name), join(folder, name))
  }
  await rm(packageDir, { recursive: true, force: true })
}

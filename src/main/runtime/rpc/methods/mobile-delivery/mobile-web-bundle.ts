/** Serve only this install's bundle over authenticated RPC: manifest, then chunks or advertised ranges, and the page's language catalog.
 * Never proxy to SSH/relay execution hosts: the phone paired with this desktop.
 * Verify/read failures map to asset-changed without exposing host paths. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  MOBILE_WEB_BUNDLE_BROTLI_RANGE_METHOD,
  MOBILE_WEB_BUNDLE_CHUNK_BYTES,
  MOBILE_WEB_BUNDLE_CHUNK_METHOD,
  MOBILE_WEB_BUNDLE_MANIFEST_METHOD,
  MOBILE_WEB_BUNDLE_PACK_FRAME_BYTES,
  MOBILE_WEB_BUNDLE_PACK_STREAM_CANCEL_METHOD,
  MOBILE_WEB_BUNDLE_PACK_STREAM_METHOD,
  MOBILE_WEB_BUNDLE_RANGE_METHOD,
  MobileWebBundleChunkParamsSchema,
  MobileWebBundlePackStreamCancelParamsSchema,
  MobileWebBundlePackStreamParamsSchema,
  MobileWebBundleRangeParamsSchema,
  type MobileWebBundleBrotliRangeResult,
  type MobileWebBundleChunkParams,
  type MobileWebBundleChunkResult,
  type MobileWebBundleErrorCode,
  type MobileWebBundleManifestResult,
  type MobileWebBundleRangeResult,
  MOBILE_WEB_BUNDLE_PACK_BYTES,
  MOBILE_WEB_BUNDLE_PACK_METHOD,
  MobileWebBundlePackParamsSchema,
  type MobileWebBundlePackParams,
  type MobileWebBundlePackResult
} from '#shared/mobile-web-bundle/bundle-rpc-contract'
import {
  mobileWebBundleAssets,
  mobileWebBundleBrotliPath,
  type MobileWebBundleAsset
} from '#shared/mobile-web-bundle/manifest-contract'
import {
  MOBILE_WEB_BUNDLE_LOCALE_CATALOG_METHOD,
  MobileWebBundleLocaleCatalogParamsSchema,
  type MobileWebBundleLocaleCatalogParams,
  type MobileWebBundleLocaleCatalogResult
} from '#shared/mobile-web-bundle/locale-catalog-contract'
import {
  loadBundledMobileWebBundle,
  type BundledMobileWebBundle
} from './bundled-mobile-web-bundle'
import { isClientDisconnectedError } from '../../../client/runtime-client-disconnect'
import {
  defineMethod,
  defineStreamingMethod,
  InvalidArgumentError,
  type RpcContext
} from '../../core'
import {
  cancelMobileWebBundlePackStream,
  runMobileWebBundlePackStream
} from './mobile-web-bundle-pack-stream'
import {
  readMobileWebBundleAssetWindow,
  verifyMobileWebBundleAsset
} from './mobile-web-bundle-asset-reader'
import {
  acquireMobileWebBundleReadSlot,
  mobileWebBundleReadBucket
} from './mobile-web-bundle-read-admission'
import { encodeMobileWebBundleRange } from './mobile-web-bundle-range-encoding'

/** Use the code as message: InvalidArgumentError has no data, and clients must branch without matching prose. */
function bundleError(code: MobileWebBundleErrorCode): InvalidArgumentError {
  return new InvalidArgumentError(code)
}

async function requireBundle(): Promise<BundledMobileWebBundle> {
  const bundle = await loadBundledMobileWebBundle()
  if (!bundle) {
    throw bundleError('mobile_web_bundle_unavailable')
  }
  return bundle
}

function abortIfDisconnected(ctx: RpcContext): void {
  if (ctx.signal?.aborted) {
    throw new Error('client_disconnected')
  }
}

/** Answer from the build's own catalog file, so the page reads the strings it was built with. */
async function readLocaleCatalog(
  params: MobileWebBundleLocaleCatalogParams,
  ctx: RpcContext
): Promise<MobileWebBundleLocaleCatalogResult> {
  const bundle = await requireBundle()
  const entry = bundle.manifest.catalogs?.find((catalog) => catalog.locale === params.locale)
  if (!entry) {
    throw bundleError('mobile_web_bundle_asset_unknown')
  }
  if (params.knownSha256 === entry.sha256) {
    return { locale: entry.locale, sha256: entry.sha256, catalog: null }
  }
  // Its own budget, so a page's one catalog read never waits behind its shell's bundle download.
  const release = acquireMobileWebBundleReadSlot(`catalog:${mobileWebBundleReadBucket(ctx)}`)
  if (!release) {
    throw bundleError('mobile_web_bundle_read_limited')
  }
  try {
    abortIfDisconnected(ctx)
    const bytes = await readFile(join(bundle.root, entry.path))
    if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
      throw bundleError('mobile_web_bundle_asset_changed')
    }
    const catalog: unknown = JSON.parse(bytes.toString('utf8'))
    if (typeof catalog !== 'object' || catalog === null || Array.isArray(catalog)) {
      throw bundleError('mobile_web_bundle_asset_changed')
    }
    return { locale: entry.locale, sha256: entry.sha256, catalog: { ...catalog } }
  } catch (error) {
    throw asContractError(error, entry.path)
  } finally {
    release()
  }
}

/** Map unreadable, missing or truncated assets to asset-changed; host paths stay private. */
function asContractError(error: unknown, path: string): unknown {
  if (error instanceof InvalidArgumentError || isClientDisconnectedError(error)) {
    return error
  }
  console.warn(`[mobile-web-bundle] read failed for ${path}:`, error)
  return bundleError('mobile_web_bundle_asset_changed')
}

/** Match exact manifest members only; never normalize, join or prefix-match client paths. */
function findAsset(bundle: BundledMobileWebBundle, path: string): MobileWebBundleAsset {
  const asset = mobileWebBundleAssets(bundle.manifest).find((candidate) => candidate.path === path)
  if (!asset) {
    throw bundleError('mobile_web_bundle_asset_unknown')
  }
  return asset
}

/** Align against the manifest-advertised grid so hosts can shrink windows without a client release; offset zero also fetches empty assets. */
function assertOffsetAddressesAWindow(
  offset: number,
  windowBytes: number,
  file: WindowSource
): void {
  if (offset % windowBytes !== 0) {
    throw bundleError('mobile_web_bundle_offset_invalid')
  }
  if (offset > 0 && offset >= file.byteLength) {
    throw bundleError('mobile_web_bundle_offset_invalid')
  }
}

/** The file a window is cut from: the asset itself, or its brotli copy. */
type WindowSource = Pick<MobileWebBundleAsset, 'path' | 'byteLength'>

/** Only assets the manifest gives a copy have one; asking for another is asking for an unlisted file. */
function brotliCopyOf(asset: MobileWebBundleAsset): WindowSource {
  if (asset.brotliByteLength === undefined) {
    throw bundleError('mobile_web_bundle_asset_unknown')
  }
  return { path: mobileWebBundleBrotliPath(asset.path), byteLength: asset.brotliByteLength }
}

/** The self-description every chunk or range reply carries, plus the raw bytes of its window. */
type VerifiedWindow = {
  header: Omit<MobileWebBundleChunkResult, 'dataBase64'>
  data: Buffer
}

type WindowRead = Pick<MobileWebBundleChunkParams, 'path' | 'offset'> & {
  /** Read the asset's brotli copy. */
  readonly brotli?: true
}

/** Check build before path: auto-update means restart from the manifest, not missing-asset. */
async function requireBuild(buildId: string): Promise<BundledMobileWebBundle> {
  const bundle = await requireBundle()
  if (buildId !== bundle.manifest.buildId) {
    throw bundleError('mobile_web_bundle_build_changed')
  }
  return bundle
}

/** Check member and alignment, for every window of a request before it takes its read slot. */
function planWindow(bundle: BundledMobileWebBundle, read: WindowRead, windowBytes: number) {
  const asset = findAsset(bundle, read.path)
  const source = read.brotli === true ? brotliCopyOf(asset) : asset
  assertOffsetAddressesAWindow(read.offset, windowBytes, source)
  return {
    asset,
    source,
    offset: read.offset,
    byteLength: Math.min(windowBytes, source.byteLength - read.offset)
  }
}

/** One read slot per request, held through encoding so deflate work is charged to it. */
async function withReadSlot<T>(ctx: RpcContext, read: () => Promise<T>): Promise<T> {
  const release = acquireMobileWebBundleReadSlot(mobileWebBundleReadBucket(ctx))
  if (!release) {
    throw bundleError('mobile_web_bundle_read_limited')
  }
  try {
    return await read()
  } finally {
    release()
  }
}

/** Check the asset's hash, then read its window. */
async function readPlannedWindow<T>(
  ctx: RpcContext,
  bundle: BundledMobileWebBundle,
  { asset, source, offset, byteLength }: ReturnType<typeof planWindow>,
  encode: (window: VerifiedWindow) => Promise<T>
): Promise<T> {
  try {
    abortIfDisconnected(ctx)
    if (!(await verifyMobileWebBundleAsset(bundle.root, bundle.manifest.buildId, asset))) {
      throw bundleError('mobile_web_bundle_asset_changed')
    }
    abortIfDisconnected(ctx)
    const data = await readMobileWebBundleAssetWindow(bundle.root, source, offset, byteLength)
    abortIfDisconnected(ctx)
    return await encode({
      header: {
        buildId: bundle.manifest.buildId,
        path: asset.path,
        offset,
        assetByteLength: asset.byteLength,
        sha256: asset.sha256,
        eof: offset + data.byteLength >= source.byteLength
      },
      data
    })
  } catch (error) {
    throw asContractError(error, asset.path)
  }
}

async function readVerifiedWindow<T>(
  ctx: RpcContext,
  params: MobileWebBundleChunkParams,
  encode: (window: VerifiedWindow) => Promise<T>,
  brotli?: true
): Promise<T> {
  const bundle = await requireBuild(params.buildId)
  const { path, offset } = params
  const window = planWindow(bundle, { path, offset, brotli }, MOBILE_WEB_BUNDLE_CHUNK_BYTES)
  return withReadSlot(ctx, () => readPlannedWindow(ctx, bundle, window, encode))
}

/** Many small files for one round trip. Read in turn, so a pack costs the disk no more than one window at a time. */
async function readPack(
  params: MobileWebBundlePackParams,
  ctx: RpcContext
): Promise<MobileWebBundlePackResult> {
  const bundle = await requireBuild(params.buildId)
  const planned = params.windows.map((read) => ({
    window: planWindow(bundle, read, MOBILE_WEB_BUNDLE_CHUNK_BYTES),
    encode: read.brotli === true ? identityWindowReply : rangeWindowReply
  }))
  // Bounds the reply frame, which one client could otherwise fill with 64 full windows.
  if (
    planned.reduce((sum, { window }) => sum + window.byteLength, 0) > MOBILE_WEB_BUNDLE_PACK_BYTES
  ) {
    throw bundleError('mobile_web_bundle_offset_invalid')
  }
  return withReadSlot(ctx, async () => {
    const windows: MobileWebBundleRangeResult[] = []
    for (const { window, encode } of planned) {
      windows.push(await readPlannedWindow(ctx, bundle, window, encode))
    }
    return { windows }
  })
}

/** Chunks and brotli windows go out as read: chunks predate encodings, and brotli output does not shrink again. */
async function rawWindowReply(window: VerifiedWindow): Promise<MobileWebBundleChunkResult> {
  return { ...window.header, dataBase64: window.data.toString('base64') }
}

async function identityWindowReply(window: VerifiedWindow): Promise<MobileWebBundleRangeResult> {
  return { ...(await rawWindowReply(window)), encoding: 'identity' }
}

async function rangeWindowReply(window: VerifiedWindow): Promise<MobileWebBundleRangeResult> {
  const encoded = await encodeMobileWebBundleRange(window.data)
  return {
    ...window.header,
    encoding: encoded.encoding,
    dataBase64: encoded.bytes.toString('base64')
  }
}

export const MOBILE_WEB_BUNDLE_METHODS = [
  defineMethod({
    name: MOBILE_WEB_BUNDLE_MANIFEST_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: null,
    handler: async (): Promise<MobileWebBundleManifestResult> => ({
      manifest: (await requireBundle()).manifest,
      chunkBytes: MOBILE_WEB_BUNDLE_CHUNK_BYTES,
      // Complete replies must arrive within the phone's stall budget even on slow relays.
      rangeBytes: MOBILE_WEB_BUNDLE_CHUNK_BYTES,
      packBytes: MOBILE_WEB_BUNDLE_PACK_BYTES,
      packFrameBytes: MOBILE_WEB_BUNDLE_PACK_FRAME_BYTES
    })
  }),
  defineMethod({
    name: MOBILE_WEB_BUNDLE_CHUNK_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: MobileWebBundleChunkParamsSchema,
    handler: (params, ctx): Promise<MobileWebBundleChunkResult> =>
      readVerifiedWindow(ctx, params, rawWindowReply)
  }),
  defineMethod({
    name: MOBILE_WEB_BUNDLE_RANGE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: MobileWebBundleRangeParamsSchema,
    handler: (params, ctx): Promise<MobileWebBundleRangeResult> =>
      readVerifiedWindow(ctx, params, rangeWindowReply)
  }),
  defineMethod({
    name: MOBILE_WEB_BUNDLE_BROTLI_RANGE_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: MobileWebBundleRangeParamsSchema,
    handler: (params, ctx): Promise<MobileWebBundleBrotliRangeResult> =>
      // The raw asset's hash still gates every window of its copy.
      readVerifiedWindow(ctx, params, rawWindowReply, true)
  }),
  defineMethod({
    name: MOBILE_WEB_BUNDLE_PACK_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: MobileWebBundlePackParamsSchema,
    handler: readPack
  }),
  defineMethod({
    name: MOBILE_WEB_BUNDLE_LOCALE_CATALOG_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: MobileWebBundleLocaleCatalogParamsSchema,
    handler: readLocaleCatalog
  }),
  defineStreamingMethod({
    name: MOBILE_WEB_BUNDLE_PACK_STREAM_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: MobileWebBundlePackStreamParamsSchema,
    handler: (params, ctx, emit) =>
      runMobileWebBundlePackStream({ loadBundle: requireBundle, params, ctx, emit })
  }),
  defineMethod({
    name: MOBILE_WEB_BUNDLE_PACK_STREAM_CANCEL_METHOD,
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'paired-desktop', teammate: 'refused' },
    params: MobileWebBundlePackStreamCancelParamsSchema,
    handler: async (params, ctx) => ({
      cancelled: cancelMobileWebBundlePackStream(ctx, params.streamId)
    })
  })
]

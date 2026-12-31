import type * as z from 'zod'
import { Platform } from 'react-native'
import { File as FsFile } from 'expo-file-system'
import {
  canPresentDocument,
  copySavedFile,
  presentDocument,
  presentPdf
} from '../../../modules/apimes-mobile-web-shell/src/index'
import { inspectPdf } from '../../../modules/apimes-mobile-web-shell/src/pdf-viewer'
import {
  documentViewParamsSchema,
  pdfViewParamsSchema,
  type pdfViewResultSchema
} from '../../mobile-web-shell/bridge/native-capabilities/bridge-native-verbs'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { mobileFileMediaMime, PDF_MIME_TYPE } from '../../files/media/mobile-file-media'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import {
  createNativeHostFileHandoff,
  hostFileRequestPath,
  type HostFileRequest
} from '../host-file-handoff/native-host-file-handoff'
import { clearCachedHandoff } from '../host-file-handoff/native-host-file-handoff-cache'
import { safeStageBasename } from '../host-file-handoff/safe-stage-basename'
import { discardUnreturnedMediaFile, freshCacheFolder } from '../media-picking/native-media-device'
import { showPdf, shownPdfClosed } from './shown-pdf'
import { documentOpenRefusal, type DocumentOpenStep } from './document-open-refusal'

type ViewRequest = ({ action: 'open' } & HostFileRequest) | { action: 'cancel' }

function createNativeViewer(
  options: Parameters<typeof createNativeHostFileHandoff>[0],
  parse: (params: unknown) => ViewRequest,
  /** The file, when this phone already has it. */
  findLocal?: (request: HostFileRequest) => Promise<FsFile | null>
) {
  // One open at a time, so the step belongs to the open that is running.
  let step: DocumentOpenStep = 'prepare'
  let run = 0
  const present: typeof options.present = (uri, file, request) => {
    step = 'launch'
    return options.present(uri, file, request)
  }
  const beforeDownload: typeof options.beforeDownload = async (request) => {
    await options.beforeDownload?.(request)
    step = 'read'
  }
  const handoff = createNativeHostFileHandoff({ ...options, beforeDownload, present })
  async function open(request: HostFileRequest) {
    run += 1
    const started = run
    const local = options.isFocused() ? await findLocal?.(request) : null
    if (started !== run || (local && !options.isFocused())) {
      throw new Error(`the ${options.noun} open was cancelled`)
    }
    await (local ? present(local.contentUri, local, request) : handoff.open(request))
  }
  function cancel() {
    run += 1
    handoff.cancel()
  }
  return {
    serve: async (params: unknown): Promise<Record<string, never>> => {
      const request = parse(params)
      if (request.action === 'open') {
        step = 'prepare'
        await open(request).catch((error: unknown) => {
          throw documentOpenRefusal(error, step, options.readClient())
        })
      } else {
        cancel()
      }
      return {}
    },
    dispose: cancel
  }
}

const PDF_FOLDER = 'apimes-studio-pdf'

/** The saved copy of this version of a chat's file, which stands in for another download. */
async function savedPdfCopy(hostId: string, request: HostFileRequest): Promise<FsFile | null> {
  const { downloadKey } = await import('../downloads/download-file')
  const { savedDownload } = await import('../downloads/download-results')
  const path = hostFileRequestPath(request)
  const saved = await savedDownload(hostId, downloadKey(hostId, request), path)
  if (saved.status !== 'readable') {
    return null
  }
  clearCachedHandoff(PDF_FOLDER)
  const copy = new FsFile(freshCacheFolder(PDF_FOLDER), safeStageBasename(path))
  try {
    await copySavedFile(saved.file.uri, copy.uri)
    if (copy.size > 0 && copy.size === (saved.file.size ?? copy.size)) {
      return copy
    }
  } catch {
    // The computer still has the file.
  }
  discardUnreturnedMediaFile(copy)
  return null
}

// Serves native.pdf.view: Quick Look on iOS, this app's own viewer on Android, or another app when the page asks for one.
export function createNativePdfViewer(
  readClient: () => RpcClient | null,
  isFocused: () => boolean,
  hostId: string
) {
  const android = Platform.OS === 'android'
  let elsewhere = false
  // What the viewer last got, so "Open with…" after it failed needs no second download.
  let last: { key: string; file: FsFile } | null = null
  const keyOf = (request: HostFileRequest) =>
    JSON.stringify([
      hostFileRequestPath(request),
      request.executionHost ?? '',
      ('attachmentPath' in request && request.revision) || 0
    ])
  const viewer = createNativeViewer(
    {
      folder: PDF_FOLDER,
      noun: 'PDF',
      outdatedHostCode: 'native_pdf_host_outdated',
      allowEmpty: false,
      readClient,
      isFocused,
      beforeDownload: async () => {
        if ((!android || elsewhere) && !(await canPresentDocument(PDF_MIME_TYPE))) {
          throw new BridgeNativeVerbRefusedError(
            'native_pdf_no_viewer',
            'No installed app opens PDFs'
          )
        }
      },
      present: async (uri, file, request) => {
        if (!android || elsewhere) {
          return presentPdf(uri)
        }
        last = { key: keyOf(request), file }
        await inspectPdf(uri)
        const { downloadKey } = await import('../downloads/download-file')
        const { savedDownload } = await import('../downloads/download-results')
        const saved = await savedDownload(
          hostId,
          downloadKey(hostId, request),
          hostFileRequestPath(request)
        )
        if (!isFocused()) {
          throw new Error('the PDF page is not focused')
        }
        showPdf({ uri, file, hostId, request, saved: saved.status === 'readable' })
      }
    },
    (params) => {
      const request = pdfViewParamsSchema.parse(params)
      if (request.action !== 'open' && request.action !== 'cancel') {
        throw new BridgeNativeVerbRefusedError('native_verb_params', 'not an open')
      }
      return request
    },
    async (request) => {
      if (!android) {
        return null
      }
      const attachment = 'attachmentPath' in request
      if ((attachment || elsewhere) && last?.key === keyOf(request) && last.file.exists) {
        return last.file
      }
      return attachment ? savedPdfCopy(hostId, request) : null
    }
  )
  return {
    serve: async (params: unknown): Promise<z.infer<typeof pdfViewResultSchema>> => {
      const request = pdfViewParamsSchema.parse(params)
      if (request.action === 'support') {
        return { inApp: android }
      }
      if (request.action === 'waitClosed') {
        return { saved: await shownPdfClosed() }
      }
      if (request.action === 'open') {
        elsewhere = request.elsewhere === true
      }
      return viewer.serve(params)
    },
    dispose: viewer.dispose
  }
}

// Serves native.document.view: Office files in Quick Look (iOS) or the installed app for their type (Android).
export function createNativeDocumentViewer(
  readClient: () => RpcClient | null,
  isFocused: () => boolean
) {
  const options: Parameters<typeof createNativeHostFileHandoff>[0] = {
    folder: 'apimes-studio-document',
    noun: 'document',
    outdatedHostCode: 'native_file_host_outdated',
    allowEmpty: false,
    readClient,
    isFocused,
    beforeDownload: async (request) => {
      const mime = mobileFileMediaMime(hostFileRequestPath(request))
      if (!mime) {
        throw new Error('the document has no known type')
      }
      if (!(await canPresentDocument(mime))) {
        throw new BridgeNativeVerbRefusedError(
          'native_document_no_viewer',
          `No installed app opens ${mime}`
        )
      }
    },
    // Android's viewer intent needs the type; the params schema admits only names that have one.
    present: async (uri, file) => {
      const mime = mobileFileMediaMime(file.name)
      if (!mime) {
        throw new Error('the document has no known type')
      }
      await presentDocument(uri, mime)
    }
  }
  return createNativeViewer(options, (params) => documentViewParamsSchema.parse(params))
}

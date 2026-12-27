import {
  canPresentDocument,
  presentDocument,
  presentPdf
} from '../../../modules/apimes-mobile-web-shell/src/index'
import {
  documentViewParamsSchema,
  pdfViewParamsSchema
} from '../../mobile-web-shell/bridge/native-capabilities/bridge-native-verbs'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import { mobileFileMediaMime, PDF_MIME_TYPE } from '../../files/media/mobile-file-media'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import {
  createNativeHostFileHandoff,
  hostFileRequestPath,
  type HostFileRequest
} from '../host-file-handoff/native-host-file-handoff'
import { documentOpenRefusal, type DocumentOpenStep } from './document-open-refusal'

type ViewRequest = ({ action: 'open' } & HostFileRequest) | { action: 'cancel' }

function createNativeViewer(
  options: Parameters<typeof createNativeHostFileHandoff>[0],
  parse: (params: unknown) => ViewRequest
) {
  // One open at a time, so the step belongs to the open that is running.
  let step: DocumentOpenStep = 'read'
  const handoff = createNativeHostFileHandoff({
    ...options,
    present: (uri, file) => {
      step = 'launch'
      return options.present(uri, file)
    }
  })
  return {
    serve: async (params: unknown): Promise<Record<string, never>> => {
      const request = parse(params)
      if (request.action === 'open') {
        step = 'read'
        await handoff.open(request).catch((error: unknown) => {
          throw documentOpenRefusal(error, step, options.readClient())
        })
      } else {
        handoff.cancel()
      }
      return {}
    },
    dispose: handoff.cancel
  }
}

export function createNativePdfViewer(
  readClient: () => RpcClient | null,
  isFocused: () => boolean
) {
  const options: Parameters<typeof createNativeHostFileHandoff>[0] = {
    folder: 'apimes-studio-pdf',
    noun: 'PDF',
    outdatedHostCode: 'native_pdf_host_outdated',
    allowEmpty: false,
    readClient,
    isFocused,
    beforeDownload: async () => {
      if (!(await canPresentDocument(PDF_MIME_TYPE))) {
        throw new BridgeNativeVerbRefusedError(
          'native_pdf_no_viewer',
          'No installed app opens PDFs'
        )
      }
    },
    present: (uri) => presentPdf(uri)
  }
  return createNativeViewer(options, (params) => pdfViewParamsSchema.parse(params))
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

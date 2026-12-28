import { useMemo } from 'react'
import { hostOs } from '../host-os'
import { parseExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import {
  NativeVerbError,
  useNativeVerbs,
  type NativeVerbReason,
  type NativeVerbs
} from '../../mobile-web-shell/bridge/native-capabilities/use-native-verbs'
import { usePageBridgeClient } from '../../transport/connection/client-context.web'
import { useWorkspaceExecutionHost } from '../../navigation/workspace-execution-host'
import { translate } from '../../i18n/mobile-i18n'
import {
  readDocumentOpenFault,
  type DocumentOpenFault
} from '../../diagnostics/document-open-fault'
import type { BridgeRpcClient } from '../../mobile-web-shell/bridge/client-state/bridge-rpc-client-contract'
import { readRuntimeStatusProbe } from '../../transport/connection/runtime-status-probe'
import { documentOpenFailureCopy } from './document-open-failure-copy'
import {
  DocumentHostOutdatedError,
  DocumentOpenFailedError,
  DocumentOpenRefusedError,
  type DocumentKind,
  type DocumentOpener
} from './document-opener-contract'

const OPEN_ATTEMPTS = 3
// A dropped connection is tried again only once it is back.
const RETRIED: readonly NativeVerbReason[] = [
  'native_verb_failed',
  'native_open_interrupted',
  'native_file_offline'
]

type OpenParams = Parameters<NativeVerbs['openPdf']>[0]

const VIEWERS: Record<
  DocumentKind,
  {
    granted: (verbs: NativeVerbs) => boolean
    open: (verbs: NativeVerbs, params: OpenParams) => Promise<void>
    cancel: (verbs: NativeVerbs) => Promise<void>
    noViewer: NativeVerbReason
    hostOutdated: NativeVerbReason
    noViewerMessage: () => string
    failedMessage: () => string
  }
> = {
  pdf: {
    granted: (verbs) => verbs.canOpenPdf,
    open: (verbs, params) => verbs.openPdf(params),
    cancel: (verbs) => verbs.cancelPdf(),
    noViewer: 'native_pdf_no_viewer',
    hostOutdated: 'native_pdf_host_outdated',
    noViewerMessage: () =>
      translate('files.pdfPreview.noViewer', 'No app on this phone can open this type of file'),
    failedMessage: () => translate('files.pdfPreview.openFailed', 'Unable to open this PDF')
  },
  office: {
    granted: (verbs) => verbs.canOpenDocuments,
    open: (verbs, params) => verbs.openDocument(params),
    cancel: (verbs) => verbs.cancelDocument(),
    noViewer: 'native_document_no_viewer',
    hostOutdated: 'native_file_host_outdated',
    noViewerMessage: () =>
      translate(
        'files.documentPreview.noViewer',
        'No app on this phone can open this type of file'
      ),
    failedMessage: () =>
      translate('files.documentPreview.openFailed', 'Unable to open this document')
  }
}

// One answer per phone app; a failed question is asked again.
const pdfSupport = new WeakMap<object, Promise<'in-app' | 'elsewhere' | 'outdated'>>()

function askPdfSupport(client: object, verbs: NativeVerbs) {
  let answer = pdfSupport.get(client)
  if (!answer) {
    answer = verbs
      .showsPdfInApp()
      .then((inApp) => (inApp ? ('in-app' as const) : ('elsewhere' as const)))
      .catch((error: unknown) => {
        if (error instanceof NativeVerbError && error.reason === 'native_verb_params') {
          return 'outdated' as const
        }
        pdfSupport.delete(client)
        throw error
      })
    pdfSupport.set(client, answer)
  }
  return answer
}

const REFUSED_BEFORE_SERVING: readonly NativeVerbReason[] = [
  'native_verb_unknown',
  'native_verb_ungranted',
  'native_verb_params',
  'native_verb_result',
  'native_verb_not_a_verb'
]

function failedStep(error: unknown): Pick<DocumentOpenFault, 'code' | 'step' | 'cause' | 'route'> {
  if (!(error instanceof NativeVerbError)) {
    return { code: 'page_error', step: 'page' }
  }
  const { reason, fault } = error
  if (fault) {
    return { code: reason, ...fault }
  }
  const step =
    reason === 'ungranted'
      ? 'page'
      : REFUSED_BEFORE_SERVING.includes(reason)
        ? 'request'
        : reason.startsWith('native_')
          ? 'app'
          : 'bridge'
  return { code: reason, step }
}

function openFault(error: unknown, client: BridgeRpcClient): DocumentOpenFault | null {
  const session = client.getShellSession()
  return readDocumentOpenFault({
    ...failedStep(error),
    at: Date.now(),
    app: session?.appVersion ?? null,
    desktop: readRuntimeStatusProbe(client)?.appVersion ?? null,
    page: session?.buildId.slice(0, 8) ?? null
  })
}

// Older shells lack the verb, so callers get null and ask for an app update instead.
export function useDocumentOpener(kind: DocumentKind): DocumentOpener | null {
  const verbs = useNativeVerbs()
  const client = usePageBridgeClient()
  const server = parseExecutionHostId(useWorkspaceExecutionHost())
  const executionHost = server?.kind === 'runtime' ? server.id : undefined
  return useMemo(() => {
    const viewer = VIEWERS[kind]
    if (!viewer.granted(verbs)) {
      return null
    }
    let cancelled = 0
    // Older phone apps drop a file when the connection changes route midway, and say only that it failed.
    const openAgain = async (params: OpenParams) => {
      const started = cancelled
      for (let attempt = 1; ; attempt += 1) {
        try {
          return await viewer.open(verbs, params)
        } catch (error) {
          if (
            attempt === OPEN_ATTEMPTS ||
            started !== cancelled ||
            !('attachmentPath' in params) ||
            !(error instanceof NativeVerbError && RETRIED.includes(error.reason)) ||
            client.getState() !== 'connected'
          ) {
            throw error
          }
        }
      }
    }
    return {
      showsInApp: () =>
        hostOs() !== 'android'
          ? Promise.resolve(true)
          : kind === 'pdf'
            ? askPdfSupport(client, verbs).then((answer) => answer === 'in-app')
            : Promise.resolve(false),
      asksElsewhere: hostOs() === 'android' && kind === 'pdf',
      closed: () => (hostOs() === 'android' ? verbs.pdfClosed() : Promise.resolve(false)),
      open: async (file, options) => {
        try {
          await openAgain({
            ...file,
            ...options,
            ...(executionHost ? { executionHost } : {})
          })
        } catch (error) {
          // A shell from before chat attachments refuses their params; only an app update helps.
          if (
            'attachmentPath' in file &&
            error instanceof NativeVerbError &&
            error.reason === 'native_verb_params'
          ) {
            throw new DocumentOpenRefusedError(
              translate(
                'files.documentPreview.attachmentNeedsUpdate',
                'Update APIMes Mobile to open chat attachments in another app.'
              )
            )
          }
          if (error instanceof NativeVerbError && error.reason === viewer.noViewer) {
            throw new DocumentOpenRefusedError(viewer.noViewerMessage())
          }
          if (error instanceof NativeVerbError && error.reason === viewer.hostOutdated) {
            throw new DocumentHostOutdatedError()
          }
          // The shell refuses files over the download cap; retrying cannot shrink them.
          if (error instanceof NativeVerbError && error.reason === 'native_media_too_large') {
            throw new DocumentOpenRefusedError(
              translate(
                'files.documentPreview.tooLarge',
                'Files larger than 256 MB can’t be opened on the phone'
              )
            )
          }
          const fault = openFault(error, client)
          const explained = documentOpenFailureCopy(
            error instanceof NativeVerbError ? error.reason : null,
            client.getState() === 'connected'
          )
          // Phone apps from before the in-app PDF viewer may not name what went wrong, or start the app at all.
          const outdated =
            !explained &&
            error instanceof NativeVerbError &&
            error.reason === 'native_verb_failed' &&
            verbs.canOpenPdf &&
            (await askPdfSupport(client, verbs).catch(() => null)) === 'outdated'
          throw new DocumentOpenFailedError(
            explained ??
              (outdated
                ? translate(
                    'files.documentPreview.appOutdated',
                    'This older version of APIMes Mobile couldn’t open the file. Update the app, or open the file in another app.'
                  )
                : viewer.failedMessage()),
            fault
          )
        }
      },
      cancel: () => {
        cancelled += 1
        void viewer.cancel(verbs).catch(() => {})
      }
    }
  }, [kind, verbs, client, executionHost])
}

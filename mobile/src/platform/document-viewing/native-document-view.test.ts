import * as z from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fsState = vi.hoisted(() => {
  let runSeq = 0
  const files = new Map<string, Uint8Array[]>()
  const deleted: string[] = []
  return {
    reset() {
      runSeq = 0
      files.clear()
      deleted.length = 0
    },
    nextFolder(name: string) {
      const prefix = `file:///cache/${name}/`
      for (const uri of files.keys()) {
        if (uri.startsWith(prefix)) {
          files.delete(uri)
        }
      }
      runSeq += 1
      return `${prefix}run-${runSeq}`
    },
    files,
    deleted
  }
})

const phone = vi.hoisted(() => ({ OS: 'ios' }))
vi.mock('react-native', () => ({
  Platform: phone,
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) }
}))

vi.mock('expo-router', () => ({
  useFocusEffect: () => {},
  useNavigation: () => ({ isFocused: () => true })
}))

vi.mock('../../transport/connection/host-client-hooks', () => ({
  useHostClient: () => ({ client: null })
}))

vi.mock('expo-file-system', () => {
  class MockFile {
    readonly uri: string
    readonly contentUri: string
    readonly name: string
    constructor(dir: { uri: string }, name: string) {
      this.name = name
      this.uri = `${dir.uri}/${name}`
      this.contentUri = `content://test.FileSystemFileProvider/cached_expo_files/${this.uri.slice('file:///cache/'.length)}`
    }
    get exists(): boolean {
      return fsState.files.has(this.uri)
    }
    get size(): number {
      return (fsState.files.get(this.uri) ?? []).reduce((sum, part) => sum + part.length, 0)
    }
    create(): void {
      fsState.files.set(this.uri, [])
    }
    open() {
      return {
        writeBytes: async (bytes: Uint8Array) => {
          fsState.files.get(this.uri)?.push(bytes)
        },
        writeBytesSync: (bytes: Uint8Array) => {
          fsState.files.get(this.uri)?.push(bytes)
        },
        close: () => {}
      }
    }
    delete(): void {
      fsState.files.delete(this.uri)
      fsState.deleted.push(this.uri)
    }
    async copy(destination: MockFile): Promise<void> {
      const existing = fsState.files.get(this.uri)
      if (!existing) {
        throw new Error('source missing')
      }
      fsState.files.set(destination.uri, [...existing])
    }
  }
  class MockDirectory {
    readonly uri: string
    constructor(parent: { uri: string }, name: string) {
      this.uri = `${parent.uri}/${name}`
    }
    get exists(): boolean {
      return false
    }
    create(): void {}
    delete(): void {}
  }
  return {
    File: MockFile,
    Directory: MockDirectory,
    Paths: { cache: { uri: 'file:///cache' } }
  }
})

vi.mock('../media-picking/native-media-device', () => ({
  freshCacheFolder: (name: string) => ({ uri: fsState.nextFolder(name) }),
  discardUnreturnedMediaFile: (file: { delete: () => void }) => {
    file.delete()
  }
}))

const inspectPdf = vi.hoisted(() => vi.fn<(uri: string) => Promise<void>>(async () => {}))
const saved = vi.hoisted((): { record: string | null } => ({ record: null }))
const copySavedFile = vi.hoisted(
  () => async (_from: string, to: string) =>
    void fsState.files.set(to, [new Uint8Array(Buffer.from('%PDF-1.4 saved'))])
)
const presentDocument = vi.hoisted(() => vi.fn<(uri: string) => Promise<void>>(async () => {}))
const presentPdf = vi.hoisted(() => vi.fn<(uri: string) => Promise<void>>(async () => {}))

vi.mock('../../../modules/apimes-mobile-web-shell/src/index', () => ({
  canPresentDocument: async () => true,
  presentDocument,
  presentPdf,
  savedFileStatus: async () => 'readable',
  copySavedFile
}))
vi.mock('../../../modules/apimes-mobile-web-shell/src/pdf-viewer', () => ({ inspectPdf }))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async () => saved.record, setItem: async () => {} }
}))

import {
  createStableLogicalRpcClient,
  type StableLogicalRpcClient
} from '../../transport/connection/stable-logical-rpc-client'
import { FakeSession } from '../../transport/connection/mobile-endpoint-supervisor-test-fakes'
import { documentOpenFailureCopy } from './document-open-failure-copy'
import {
  documentViewParamsSchema,
  pdfViewParamsSchema,
  readBridgeNativeVerbCall
} from '../../mobile-web-shell/bridge/native-capabilities/bridge-native-verbs'
import {
  BridgeErrorCaptureSchema,
  captureBridgeError,
  reconstructBridgeError
} from '../../mobile-web-shell/bridge/protocol/bridge-error-capture'
import { createNativeVerbServer } from '../../mobile-web-shell/native-capabilities/bridge-host-native-verbs'
import { downloadMobileFileMedia } from '../../files/media/mobile-file-media-download'
import { createNativeDocumentViewer, createNativePdfViewer } from './native-document-view'
import { closeShownPdf, markShownPdfSaved, readShownPdf } from './shown-pdf'
import { createNativeHostFileHandoff } from '../host-file-handoff/native-host-file-handoff'
import { BridgeNativeVerbRefusedError } from '../../mobile-web-shell/host-bridge/bridge-host-errors'
import type { MobileFilePreviewRpcSender } from '../../files/preview/mobile-file-preview-operations'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import type { SendRequestOptions } from '../../transport/rpc/unvalidated-rpc-request-port'

function makeFakeRpcClient(sendRequest: MobileFilePreviewRpcSender['sendRequest']): RpcClient {
  return {
    sendRequest,
    subscribe: () => () => {},
    updateTerminalSubscriptionViewport: () => {},
    getState: () => 'connected',
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => null,
    getGeneration: () => 1,
    onStateChange: () => () => {},
    notifyForeground: () => {},
    close: () => {}
  }
}

describe('document bridge verb schema boundary', () => {
  it('accepts allowlisted Office extensions case-insensitively and rejects traversal or non-Office paths', () => {
    for (const relativePath of [
      'docs/report.docx',
      'decks/Q4.PPTX',
      'sheets/budget.xlsx',
      'legacy/notes.doc',
      'legacy/slides.ppt',
      'legacy/data.xls'
    ]) {
      expect(
        documentViewParamsSchema.safeParse({ action: 'open', worktreeId: 'wt-1', relativePath })
          .success
      ).toBe(true)
    }

    for (const relativePath of [
      'spec.pdf',
      'index.html',
      '.docx',
      '../secret.docx',
      'docs/../secret.docx',
      '/etc/report.docx',
      'C:\\Users\\report.docx',
      'docs/report\0.docx'
    ]) {
      expect(
        documentViewParamsSchema.safeParse({ action: 'open', worktreeId: 'wt-1', relativePath })
          .success
      ).toBe(false)
    }

    // Legacy PDF verb stays PDF-only for mixed-version shells.
    expect(
      pdfViewParamsSchema.safeParse({
        action: 'open',
        worktreeId: 'wt-1',
        relativePath: 'spec.pdf'
      }).success
    ).toBe(true)
    expect(
      pdfViewParamsSchema.safeParse({
        action: 'open',
        worktreeId: 'wt-1',
        relativePath: 'report.docx'
      }).success
    ).toBe(false)

    // A chat attachment opens only from the host's attachment store, and only as its verb's type.
    const store = '/Users/me/Library/agent-session-attachments/12345678-1234-1234-1234-123456789abc'
    const attachment = (attachmentPath: string) => ({ action: 'open', attachmentPath })
    expect(pdfViewParamsSchema.safeParse(attachment(`${store}/spec.pdf`)).success).toBe(true)
    expect(documentViewParamsSchema.safeParse(attachment(`${store}/deck.pptx`)).success).toBe(true)
    for (const attachmentPath of [
      '/Users/me/Downloads/spec.pdf',
      `${store}/../../secrets/spec.pdf`,
      `${store}/deck.pptx`
    ]) {
      expect(pdfViewParamsSchema.safeParse(attachment(attachmentPath)).success).toBe(false)
    }

    // Ungranted shells refuse native.document.view explicitly without touching native.pdf.view.
    expect(
      readBridgeNativeVerbCall({
        method: 'native.document.view',
        granted: ['native.pdf.view'],
        params: { action: 'open', worktreeId: 'wt-1', relativePath: 'report.docx' }
      })
    ).toMatchObject({ ok: false, refusal: 'ungranted' })
  })
})

describe('createNativeHostFileHandoff cache reuse, invalidation and failure handling', () => {
  beforeEach(() => {
    fsState.reset()
  })

  it('reuses cached files across page sessions and share, invalidates on same-size mtime change, and keeps file across transient presenter error', async () => {
    const rev1 = Buffer.from('0123456789').toString('base64')
    const rev2 = Buffer.from('abcdefghij').toString('base64')
    let mtime = 1000
    let body = rev1
    let chunkReads = 0

    const client = makeFakeRpcClient(
      vi.fn<MobileFilePreviewRpcSender['sendRequest']>(
        async (method: string): Promise<RpcResponse> => {
          if (method === 'files.stat') {
            return {
              id: 's',
              ok: true,
              result: { size: 10, isDirectory: false, mtime, ctime: 900 }
            }
          }
          chunkReads += 1
          return {
            id: 'c',
            ok: true,
            result: { contentBase64: body, bytesRead: 10, eof: true }
          }
        }
      )
    )

    const presented: string[] = []
    let nextPresentError: Error | null = null
    const makeViewer = () =>
      createNativeHostFileHandoff({
        folder: 'apimes-studio-document',
        noun: 'document',
        outdatedHostCode: 'native_file_host_outdated',
        allowEmpty: false,
        readClient: () => client,
        isFocused: () => true,
        present: async (uri) => {
          if (nextPresentError) {
            const err = nextPresentError
            nextPresentError = null
            throw err
          }
          presented.push(uri)
        }
      })

    const request = { worktreeId: 'wt-1', relativePath: 'docs/report.docx' }

    // Cold open downloads once.
    await makeViewer().open(request)
    expect(chunkReads).toBe(1)
    expect(presented).toEqual(['file:///cache/apimes-studio-document/run-1/report.docx'])

    // Recreated viewer (new page session) reuses the cached file with zero chunk reads.
    await makeViewer().open(request)
    expect(chunkReads).toBe(1)

    // Sharing the just-viewed file copies locally into apimes-studio-file-share with zero chunk reads so preview eviction cannot break Share.
    const shared: string[] = []
    await createNativeHostFileHandoff({
      folder: 'apimes-studio-file-share',
      noun: 'file',
      outdatedHostCode: 'native_file_host_outdated',
      allowEmpty: true,
      readClient: () => client,
      isFocused: () => true,
      present: async (uri) => {
        shared.push(uri)
      }
    }).open(request)
    expect(chunkReads).toBe(1)
    expect(shared).toEqual(['file:///cache/apimes-studio-file-share/run-2/report.docx'])

    // Opening another document evicts apimes-studio-document, while the Share copy retains the original bytes.
    await makeViewer().open({ worktreeId: 'wt-1', relativePath: 'docs/other.docx' })
    expect(fsState.files.has('file:///cache/apimes-studio-document/run-1/report.docx')).toBe(false)
    expect(
      Buffer.concat(
        fsState.files.get('file:///cache/apimes-studio-file-share/run-2/report.docx') ?? []
      ).toString()
    ).toBe('0123456789')
    // Restore report.docx in apimes-studio-document from apimes-studio-file-share with zero additional chunk reads.
    await makeViewer().open(request)
    expect(chunkReads).toBe(2)

    // Transient presentation error (e.g. Quick Look busy) preserves the cached file for Retry.
    nextPresentError = new Error('Another screen is already being presented')
    await expect(makeViewer().open(request)).rejects.toThrow(
      'Another screen is already being presented'
    )
    expect(fsState.deleted).toEqual([])
    await makeViewer().open(request)
    expect(chunkReads).toBe(2)

    // Same-size file with a newer mtime invalidates cache and re-downloads.
    mtime = 2000
    body = rev2
    await makeViewer().open(request)
    expect(chunkReads).toBe(3)
    expect(presented.at(-1)).toBe('file:///cache/apimes-studio-document/run-5/report.docx')

    // Viewer refusal leaves the verified bytes in cache so Share can copy locally without re-downloading.
    nextPresentError = new BridgeNativeVerbRefusedError(
      'native_document_no_viewer',
      'No installed app opens this document'
    )
    await expect(makeViewer().open(request)).rejects.toThrow('No installed app opens this document')
    expect(fsState.deleted).toEqual([])

    // Hosts omitting ctime (e.g. older SSH stat) skip cache reuse rather than risking same-size stale bytes.
    const noCtimeClient = makeFakeRpcClient(
      vi.fn<MobileFilePreviewRpcSender['sendRequest']>(
        async (method: string): Promise<RpcResponse> => {
          if (method === 'files.stat') {
            return { id: 's', ok: true, result: { size: 10, isDirectory: false, mtime } }
          }
          chunkReads += 1
          return { id: 'c', ok: true, result: { contentBase64: body, bytesRead: 10, eof: true } }
        }
      )
    )
    const noCtimeViewer = createNativeHostFileHandoff({
      folder: 'apimes-studio-document',
      noun: 'document',
      outdatedHostCode: 'native_file_host_outdated',
      allowEmpty: false,
      readClient: () => noCtimeClient,
      isFocused: () => true,
      present: async () => {}
    })
    await noCtimeViewer.open(request)
    await noCtimeViewer.open(request)
    expect(chunkReads).toBe(5)
  })

  it('passes AbortSignal to RPC requests and disposes the active sink immediately on abort', async () => {
    const controller = new AbortController()
    let receivedSignal: AbortSignal | undefined
    let disposed = 0
    let releaseChunk: (() => void) | undefined

    const client: MobileFilePreviewRpcSender = {
      sendRequest: vi.fn<MobileFilePreviewRpcSender['sendRequest']>(
        (method: string, _params?: unknown, options?: SendRequestOptions): Promise<RpcResponse> => {
          receivedSignal = options?.signal
          if (method === 'files.stat') {
            return Promise.resolve({
              id: 's',
              ok: true,
              result: { size: 10, isDirectory: false, mtime: 1000 }
            })
          }
          return new Promise<RpcResponse>((resolve) => {
            releaseChunk = () =>
              resolve({
                id: 'c',
                ok: true,
                result: {
                  contentBase64: Buffer.from('hello-docx').toString('base64'),
                  bytesRead: 10,
                  eof: true
                }
              })
          })
        }
      )
    }

    const promise = downloadMobileFileMedia(
      client,
      { worktreeId: 'wt-1', relativePath: 'report.docx' },
      () => ({
        append: () => {},
        finish: () => 'file:///cache/report.docx',
        dispose: () => {
          disposed += 1
        }
      }),
      controller.signal,
      () => {}
    )

    // Wait for stat to finish and chunk request to enter flight.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(receivedSignal).toBe(controller.signal)
    expect(disposed).toBe(0)

    controller.abort()
    expect(disposed).toBe(1)

    releaseChunk?.()
    await expect(promise).rejects.toThrow('Media download cancelled')
    expect(disposed).toBe(1)
  })
})

describe('opening a chat PDF', () => {
  const attachmentPath =
    '/Users/me/agent-session-attachments/12345678-1234-1234-1234-123456789abc/客户手册-示例.pdf'

  let reads = 0
  function pdfViewer(timeouts = 0) {
    const body = Buffer.from('%PDF-1.4 示例')
    let missed = 0
    const client = makeFakeRpcClient(async (method, params): Promise<RpcResponse> => {
      if (method === 'status.get') {
        return {
          id: 's',
          ok: true,
          result: { capabilities: ['native-chat.text-attachment-read.v1'] }
        }
      }
      reads += 1
      const { offset, length } = z.object({ offset: z.number(), length: z.number() }).parse(params)
      if (length > 1 && missed < timeouts) {
        missed += 1
        throw new Error('Request timed out: agentSessionAttachment.readTextChunk')
      }
      const bytes = body.subarray(offset, offset + length)
      return {
        id: 'c',
        ok: true,
        result: {
          snapshot: 'a'.repeat(64),
          size: body.length,
          contentBase64: bytes.toString('base64'),
          bytesRead: bytes.length,
          eof: offset + bytes.length === body.length
        }
      }
    })
    return createNativePdfViewer(
      () => client,
      () => true,
      'host-1'
    )
  }
  const openPdf = (timeouts: number) =>
    pdfViewer(timeouts).serve({ action: 'open', attachmentPath })

  beforeEach(() => {
    fsState.reset()
    presentPdf.mockReset()
    phone.OS = 'ios'
    saved.record = null
    reads = 0
    closeShownPdf()
  })

  it('keeps the download when a slow link misses a range deadline', async () => {
    await openPdf(2)
    const uri = presentPdf.mock.calls[0]![0]
    expect(uri.endsWith('/客户手册-示例.pdf')).toBe(true)
    expect(Buffer.concat(fsState.files.get(uri) ?? []).toString()).toBe('%PDF-1.4 示例')
  })

  const RANGE = 262_143
  const pdfBytes = (fill: string) => Buffer.alloc(RANGE * 3, fill)

  /** A connection to a computer that holds `body`; `onRange` runs as each full range is answered. */
  function connectionTo(body: Buffer, onRange: () => void = () => {}) {
    const session = new FakeSession('connected')
    const snapshot = body.toString('utf8', 0, 1).repeat(64)
    session.sendRequest.mockImplementation(async (method, params): Promise<RpcResponse> => {
      if (method === 'status.get') {
        const capabilities = ['native-chat.text-attachment-read.v1']
        return { id: 's', ok: true, result: { capabilities } }
      }
      if (method === 'files.stat') {
        const stat = { size: body.length, isDirectory: false, mtime: body[0], ctime: body[0] }
        return { id: 's', ok: true, result: stat }
      }
      const { offset, length, expectedSnapshot } = z
        .object({ offset: z.number(), length: z.number(), expectedSnapshot: z.string().optional() })
        .parse(params)
      if (expectedSnapshot && expectedSnapshot !== snapshot) {
        return { id: 'c', ok: false, error: { code: 'failed', message: 'Attachment changed.' } }
      }
      const bytes = body.subarray(offset, offset + length)
      if (length > 1) {
        onRange()
      }
      return {
        id: 'c',
        ok: true,
        result: {
          snapshot,
          size: body.length,
          contentBase64: bytes.toString('base64'),
          bytesRead: bytes.length,
          eof: offset + bytes.length === body.length
        }
      }
    })
    return session
  }
  const shownBytes = () => Buffer.concat(fsState.files.get(presentPdf.mock.calls[0]![0]) ?? [])

  describe('on Hermes, whose finally calls whatever it is given', () => {
    const { finally: lenient } = Promise.prototype
    beforeEach(() => {
      presentDocument.mockClear()
      vi.spyOn(Promise.prototype, 'finally').mockImplementation(function (
        this: Promise<unknown>,
        settle
      ) {
        return lenient.call(this, () => settle!())
      })
    })
    afterEach(() => {
      vi.mocked(Promise.prototype.finally).mockRestore()
    })

    it.each([
      ['PDF', 'lan'],
      ['PDF', 'relay'],
      ['PDF', 'p2p'],
      ['Word file', 'lan'],
      ['Word file', 'relay'],
      ['Word file', 'p2p']
    ] as const)('opens a chat %s over %s', async (kind, path) => {
      const client = createStableLogicalRpcClient(connectionTo(pdfBytes('a')), path)
      const [create, shown, file] =
        kind === 'PDF'
          ? [createNativePdfViewer, presentPdf, attachmentPath]
          : [createNativeDocumentViewer, presentDocument, attachmentPath.replace('.pdf', '.docx')]
      const viewer = create(
        () => client,
        () => true,
        'host-1'
      )
      await viewer.serve({ action: 'open', attachmentPath: file })
      const stored = fsState.files.get(shown.mock.calls[0]![0]) ?? []
      expect(Buffer.concat(stored).equals(pdfBytes('a'))).toBe(true)
    })
  })

  it.each([
    ['resumes', 'a'],
    ['starts over on a changed file', 'b']
  ])('%s when the relay gives way to a direct connection midway', async (_name, fill) => {
    let moved = false
    const direct = connectionTo(pdfBytes(fill))
    const relay = connectionTo(pdfBytes('a'), () => {
      if (!moved) {
        moved = true
        void client.migrateTo(direct, 'p2p', undefined, () => false)
      }
    })
    const client = createStableLogicalRpcClient(relay, 'relay')
    const viewer = createNativePdfViewer(
      () => client,
      () => true,
      'host-1'
    )
    await viewer.serve({ action: 'open', attachmentPath })
    expect(client.getActivePath()).toBe('p2p')
    expect(shownBytes().equals(pdfBytes(fill))).toBe(true)
  })

  it.each([
    ['resumes', 'a'],
    ['starts over on a changed file', 'b']
  ])('%s when the connection drops under a workspace PDF', async (_name, fill) => {
    let dropped = false
    const relay = connectionTo(pdfBytes('a'), () => {
      if (!dropped) {
        dropped = true
        client.suspendActiveSession()
        setTimeout(() => client.resumeDial(connectionTo(pdfBytes(fill)), 'relay'), 5)
        throw new Error('Connection closed')
      }
    })
    const client = createStableLogicalRpcClient(relay, 'relay')
    const viewer = createNativePdfViewer(
      () => client,
      () => true,
      'host-1'
    )
    await viewer.serve({ action: 'open', worktreeId: 'wt-1', relativePath: 'docs/spec.pdf' })
    expect(shownBytes().equals(pdfBytes(fill))).toBe(true)
  })

  const chatPdf = { action: 'open', attachmentPath }
  const workspacePdf = { action: 'open', worktreeId: 'wt-1', relativePath: 'docs/spec.pdf' }

  it.each([
    ['a chat PDF', chatPdf],
    ['a workspace PDF', workspacePdf]
  ])('waits for a reconnect that was under way when %s was tapped', async (_name, params) => {
    const direct = connectionTo(pdfBytes('a'))
    const answer = direct.sendRequest.getMockImplementation()!
    direct.sendRequest.mockImplementation(async (...args) => {
      if (direct.getState() !== 'connected') {
        throw new Error(`Not connected: ${args[0]}`)
      }
      return answer(...args)
    })
    direct.publishState('reconnecting')
    const client = createStableLogicalRpcClient(direct, 'lan')
    const viewer = createNativePdfViewer(
      () => client,
      () => true,
      'host-1'
    )
    setTimeout(() => direct.publishState('connecting'), 5)
    setTimeout(() => direct.publishState('connected'), 40)
    await viewer.serve(params)
    expect(shownBytes().equals(pdfBytes('a'))).toBe(true)
  })

  it.each([
    ['suspended', (client: StableLogicalRpcClient) => client.suspendActiveSession()],
    ['no longer paired', (client: StableLogicalRpcClient) => client.setPairingRejected(true)],
    [
      'refused as the computer is off',
      (client: StableLogicalRpcClient) => client.setRelayHostReachability('host-offline')
    ]
  ])('does not wait for a connection that is %s', async (_name, stop) => {
    const session = new FakeSession('reconnecting')
    session.sendRequest.mockRejectedValue(new Error('Not connected'))
    const client = createStableLogicalRpcClient(session, 'relay')
    stop(client)
    const viewer = createNativePdfViewer(
      () => client,
      () => true,
      'host-1'
    )
    await expect(viewer.serve(chatPdf)).rejects.toMatchObject({ code: 'native_file_offline' })
  })

  it('stops waiting for a reconnect once the open is cancelled', async () => {
    const session = new FakeSession('reconnecting')
    session.sendRequest.mockRejectedValue(new Error('Not connected'))
    const client = createStableLogicalRpcClient(session, 'lan')
    const waiting = vi.spyOn(client, 'onStateChange')
    const viewer = createNativePdfViewer(
      () => client,
      () => true,
      'host-1'
    )
    const open = viewer.serve(chatPdf).catch((error: unknown) => String(error))
    await vi.waitFor(() => expect(waiting).toHaveBeenCalled())
    await viewer.serve({ action: 'cancel' })
    expect(await open).toMatch(/abort/i)
    expect(session.sendRequest).not.toHaveBeenCalled()
  })

  it('tells a timeout from a phone that refuses to start the viewer', async () => {
    await expect(openPdf(3)).rejects.toMatchObject({ code: 'native_file_timeout' })
    presentPdf.mockRejectedValueOnce(new Error('Permission Denial: not exported'))
    await expect(openPdf(0)).rejects.toMatchObject({ code: 'native_viewer_failed' })
  })
  // Every one of these reached the page as an unexplained `native_verb_failed`.
  it('names a link that drops under a connection that still reads as up', async () => {
    const direct = connectionTo(pdfBytes('a'), () => {
      throw new Error('Connection interrupted')
    })
    const client = createStableLogicalRpcClient(direct, 'lan')
    const viewer = createNativePdfViewer(
      () => client,
      () => true,
      'host-1'
    )
    await expect(viewer.serve(chatPdf)).rejects.toMatchObject({
      code: 'native_file_offline',
      fault: { step: 'read', cause: 'ConnectionLost', route: 'lan' }
    })
  })

  it('names a phone that cannot make the folder for the file', async () => {
    vi.spyOn(fsState, 'nextFolder').mockImplementationOnce(() => {
      throw new Error('ERR /private/var/客户手册-示例.pdf')
    })
    await expect(openPdf(0)).rejects.toMatchObject({
      code: 'native_file_write_failed',
      fault: { step: 'write', cause: 'Error' }
    })
  })

  it('carries where an open stopped to the page, and none of the message', async () => {
    presentPdf.mockRejectedValueOnce(new TypeError(`cannot show ${attachmentPath}`))
    const viewer = pdfViewer()
    const serve = createNativeVerbServer({
      granted: ['native.pdf.view'],
      serveVerb: (_verb, params) => viewer.serve(params)
    })
    const refused = await serve('1', 'native.pdf.view', chatPdf).catch((error: unknown) => error)
    const frame = JSON.stringify(captureBridgeError(refused))
    expect(frame).not.toContain('客户手册')
    const received = BridgeErrorCaptureSchema.parse(JSON.parse(frame))
    expect(reconstructBridgeError(received)).toMatchObject({
      code: 'native_viewer_failed',
      cause: { code: { step: 'launch', cause: 'TypeError' } }
    })
  })
  it('names an open the phone dropped because its page was covered', async () => {
    const direct = connectionTo(pdfBytes('a'))
    const client = createStableLogicalRpcClient(direct, 'lan')
    const viewer = createNativePdfViewer(
      () => client,
      () => direct.sendRequest.mock.calls.length === 0,
      'host-1'
    )
    await expect(viewer.serve(chatPdf)).rejects.toMatchObject({ code: 'native_open_interrupted' })
  })
  it('keeps the reason the phone gave when the connection has dropped since', () => {
    expect(documentOpenFailureCopy('native_viewer_failed', false)).toBe(
      'The file downloaded, but the phone couldn’t start an app to show it.'
    )
    expect(documentOpenFailureCopy('native_file_no_space', false)).toBe(
      'This phone is out of space. Free some up, then retry.'
    )
    const offline =
      'The connection to your computer dropped before the file arrived. Reconnect, then retry.'
    expect(documentOpenFailureCopy('native_verb_failed', false)).toBe(offline)
    expect(documentOpenFailureCopy(null, false)).toBe(offline)
    expect(documentOpenFailureCopy('native_verb_failed', true)).toBeNull()
  })

  it('shows a PDF inside the Android app, and hands the same file on when asked', async () => {
    phone.OS = 'android'
    const viewer = pdfViewer()
    expect(await viewer.serve({ action: 'support' })).toEqual({ inApp: true })
    await viewer.serve({ action: 'open', attachmentPath })
    const uri = readShownPdf()?.uri
    expect(uri?.endsWith('/客户手册-示例.pdf')).toBe(true)
    expect(presentPdf).not.toHaveBeenCalled()

    const closed = viewer.serve({ action: 'waitClosed' })
    markShownPdfSaved()
    closeShownPdf()
    expect(await closed).toEqual({ saved: true })

    const before = reads
    await viewer.serve({ action: 'open', attachmentPath, elsewhere: true })
    expect(presentPdf).toHaveBeenCalledExactlyOnceWith(uri)
    expect(readShownPdf()).toBeNull()
    expect(reads).toBe(before)
  })

  it('opens the saved copy without the computer, unless it is no longer the same size', async () => {
    phone.OS = 'android'
    const record = (size: number) =>
      JSON.stringify({ uri: 'content://media/1', mime: 'application/pdf', size })
    saved.record = record('%PDF-1.4 saved'.length)
    await pdfViewer().serve({ action: 'open', attachmentPath })
    expect(readShownPdf()?.saved).toBe(true)
    expect(reads).toBe(0)

    saved.record = record(999)
    await pdfViewer().serve({ action: 'open', attachmentPath })
    expect(reads).toBeGreaterThan(0)
  })

  it('refuses a locked PDF by name, before covering the screen', async () => {
    phone.OS = 'android'
    inspectPdf.mockRejectedValueOnce(
      Object.assign(new Error('password'), { code: 'native_pdf_encrypted' })
    )
    await expect(openPdf(0)).rejects.toMatchObject({ code: 'native_pdf_encrypted' })
    expect(readShownPdf()).toBeNull()
  })
})

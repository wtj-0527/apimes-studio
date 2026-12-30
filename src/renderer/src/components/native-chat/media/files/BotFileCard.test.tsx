// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  NativeChatFileOpenContext,
  NativeChatLinkClickContext
} from '../../links/actions/native-chat-link-click-context'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import type { PluginHostListEntry } from '#shared/plugins/plugin-list-entry'
import { chatFileSaveAsAt } from './chat-file-save-as'
import { BotFileCard, BotFileCardView } from './BotFileCard'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { BotFileDownloadState } from './bot-file-download-store'

vi.mock('../text/native-chat-text-attachment-read', () => ({
  createChatAttachmentReader: () => async (request: { offset: number }) => ({
    snapshot: '0'.repeat(64),
    size: 3,
    bytesRead: 3 - request.offset,
    contentBase64: 'YWJj',
    eof: true
  })
}))

afterEach(cleanup)

const PATH =
  '/tmp/agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/quarterly-report-final.zip'

it('routes stored Markdown through chat links and falls back to the text preview', () => {
  const path = PATH.replace('.zip', '.md')
  const href = createNativeChatFileHref(path, 'literal')
  const onLinkClick = vi.fn()
  const card = (
    <TooltipProvider>
      <BotFileCard path={path} runtimeContext={null} />
    </TooltipProvider>
  )
  const { rerender } = render(
    <NativeChatLinkClickContext value={onLinkClick}>{card}</NativeChatLinkClickContext>
  )

  fireEvent.click(screen.getByText('quarterly-report-final'))
  expect(onLinkClick).toHaveBeenCalledExactlyOnceWith(expect.anything(), href)
  fireEvent.click(screen.getByRole('button', { name: 'Open: quarterly-report-final.md' }))
  expect(onLinkClick).toHaveBeenNthCalledWith(2, expect.anything(), href)
  expect(screen.queryByRole('dialog')).toBeNull()

  rerender(card)
  fireEvent.click(screen.getByRole('button', { name: 'Open: quarterly-report-final.md' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Copy contents' })).toBeTruthy()
})

function renderCard(state: BotFileDownloadState) {
  const actions = { onStart: vi.fn(), onCancel: vi.fn(), onOpen: vi.fn(), onShowFolder: null }
  render(
    <TooltipProvider>
      <BotFileCardView path={PATH} state={state} size={36 * 1024 * 1024} {...actions} />
    </TooltipProvider>
  )
  return actions
}

describe('BotFileCardView', () => {
  it('offers exactly the action each save state allows', () => {
    let actions = renderCard({ status: 'idle' })
    expect(screen.getByText('ZIP · 36.0 MB')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Download: quarterly-report-final.zip' }))
    expect(actions.onStart).toHaveBeenCalledOnce()
    cleanup()

    actions = renderCard({
      status: 'running',
      bytes: 9 * 1024 * 1024,
      total: 36 * 1024 * 1024,
      speed: 0
    })
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25')
    // A running save has no second start: only Cancel.
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: /Cancel download/ }))
    expect(actions.onCancel).toHaveBeenCalledOnce()
    expect(actions.onStart).not.toHaveBeenCalled()
    cleanup()

    actions = renderCard({ status: 'failed', reason: 'Lost the host', detail: 'socket closed' })
    expect(screen.getByText('Lost the host')).toBeTruthy()
    // The card and its retry icon both retry.
    for (const button of screen.getAllByRole('button', { name: /^Retry download/ })) {
      fireEvent.click(button)
    }
    expect(actions.onStart).toHaveBeenCalledTimes(2)
    cleanup()
  })
})

describe('a file from another computer', () => {
  // The chat's file is on the paired computer; every path below is on this one.
  const target = { kind: 'environment', environmentId: 'office' } as const
  const runtimeContext: RuntimeFileOperationArgs = {
    target,
    worktreeId: null,
    worktreePath: null
  }
  const store = '/srv/agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
  const startDownloadedFile = vi.fn()
  const finishDownloadedFile = vi.fn()
  const openFilePath = vi.fn()
  const openInFileManager = vi.fn()
  const pathExists = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(toast, 'error').mockReturnValue('')
    vi.stubGlobal('api', {
      fs: {
        startDownloadedFile,
        finishDownloadedFile,
        appendDownloadedFileChunk: async () => ({ ok: true }),
        cancelDownloadedFile: async () => ({ ok: true })
      },
      shell: { openFilePath, openInFileManager, pathExists }
    })
  })

  function showCard(name: string) {
    render(
      <TooltipProvider>
        <BotFileCard path={`${store}/${name}`} runtimeContext={runtimeContext} />
      </TooltipProvider>
    )
  }

  function saveTo(savedPath: string) {
    startDownloadedFile.mockResolvedValueOnce({
      canceled: false,
      transferId: 't',
      destinationPath: savedPath
    })
    finishDownloadedFile.mockResolvedValueOnce({ canceled: false, destinationPath: savedPath })
  }

  const button = (name: string) => screen.findByRole('button', { name })

  it('saves where the user picks, then opens and reveals only that copy', async () => {
    const saved = '/Users/me/Client visits/visit.zip'
    showCard('visit.zip')
    startDownloadedFile.mockResolvedValueOnce({ canceled: true })
    fireEvent.click(await button('Download: visit.zip'))
    await button('Download: visit.zip')
    expect(finishDownloadedFile).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()

    saveTo(saved)
    fireEvent.click(await button('Download: visit.zip'))
    const folder = await button('Open folder: visit.zip')
    expect(screen.getByText('Saved to Client visits · 3 B')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Download: visit.zip' })).toBeNull()

    openInFileManager.mockResolvedValue({ ok: true })
    fireEvent.click(folder)
    expect(openInFileManager).toHaveBeenCalledExactlyOnceWith(saved, 'local')

    openFilePath.mockResolvedValue(false)
    pathExists.mockResolvedValue(true)
    fireEvent.click(await button('Open: visit.zip'))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(
        'No app on this computer opened this file.'
      )
    )
    expect(openFilePath).toHaveBeenCalledExactlyOnceWith(saved, 'local')

    // Backing out of another copy keeps the first one.
    startDownloadedFile.mockResolvedValueOnce({ canceled: true })
    chatFileSaveAsAt(screen.getByTestId('bot-file-card'))?.()
    await waitFor(() => expect(startDownloadedFile).toHaveBeenCalledTimes(3))
    await button('Open folder: visit.zip')
  })

  it('offers the download again once the saved copy is gone', async () => {
    showCard('gone.zip')
    for (const lose of ['folder', 'open']) {
      saveTo('/Users/me/Downloads/gone.zip')
      fireEvent.click(await button('Download: gone.zip'))
      const folder = await button('Open folder: gone.zip')
      if (lose === 'folder') {
        openInFileManager.mockResolvedValue({ ok: false, reason: 'not-found' })
        fireEvent.click(folder)
      } else {
        openFilePath.mockResolvedValue(false)
        pathExists.mockResolvedValue(false)
        fireEvent.click(await button('Open: gone.zip'))
      }
      await button('Download: gone.zip')
      expect(toast.error).toHaveBeenLastCalledWith(
        'File not found. It may have been moved or deleted.'
      )
    }
    expect(toast.error).toHaveBeenCalledTimes(2)
  })
})

describe('a file an enabled plugin opens', () => {
  const store = '/data/agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
  const saved = '/Users/me/Downloads/saved.docx'
  const openFilePath = vi.fn()
  const pathExists = vi.fn()
  const openClientFile = vi.fn()

  function plugin(
    id: string,
    status: PluginHostListEntry['status'],
    extensions: string[]
  ): PluginHostListEntry {
    return {
      pluginKey: `acme.${id}`,
      name: id,
      publisher: 'acme',
      version: '1.0.0',
      consentFingerprint: null,
      needsReconsent: false,
      isDev: false,
      official: false,
      bundled: false,
      capabilities: [],
      hasWorker: false,
      restarts: 0,
      status,
      panels: [],
      commands: [],
      customEditors: [
        { id, title: id, extensions, filenames: [], priority: 'default', contentKind: 'bytes' }
      ]
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('api', {
      fs: {
        startDownloadedFile: async () => ({
          canceled: false,
          transferId: 't',
          destinationPath: saved
        }),
        finishDownloadedFile: async () => ({ canceled: false, destinationPath: saved }),
        appendDownloadedFileChunk: async () => ({ ok: true }),
        cancelDownloadedFile: async () => ({ ok: true })
      },
      shell: { openFilePath, pathExists }
    })
    pathExists.mockResolvedValue(true)
    openFilePath.mockResolvedValue(true)
  })

  function openCard(name: string, environmentId?: string) {
    const target = environmentId
      ? ({ kind: 'environment', environmentId } as const)
      : ({ kind: 'local' } as const)
    render(
      <TooltipProvider>
        <NativeChatFileOpenContext
          value={{
            worktreeId: 'w1',
            worktreePath: '/bots/cos',
            resolvePath: () => null,
            destinationFor: () => 'editor',
            open: vi.fn(),
            openClientFile
          }}
        >
          <BotFileCard
            path={`${store}/${name}`}
            runtimeContext={{ target, worktreeId: null, worktreePath: null }}
          />
        </NativeChatFileOpenContext>
      </TooltipProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: `Open: ${name}` }))
  }

  it('opens Office and drawing files in the app, not with the system or as raw text', async () => {
    usePluginPanelsStore
      .getState()
      .setPlugins([
        plugin('office', 'idle', ['.docx', '.docm', '.xlsx', '.pptx']),
        plugin('word', 'idle', ['.docx']),
        plugin('board', 'idle', ['.excalidraw'])
      ])
    for (const name of ['a.docx', 'b.docm', 'c.xlsx', 'd.pptx', 'e.excalidraw']) {
      openCard(name)
      await waitFor(() => expect(openClientFile).toHaveBeenLastCalledWith(`${store}/${name}`))
      expect(screen.queryByRole('dialog')).toBeNull()
      cleanup()
    }
    expect(openFilePath).not.toHaveBeenCalled()
  })

  it('opens the copy saved here for a file on another computer', async () => {
    usePluginPanelsStore.getState().setPlugins([plugin('word', 'idle', ['.docx'])])
    openCard('remote.docx', 'office')
    await waitFor(() => expect(openClientFile).toHaveBeenCalledExactlyOnceWith(saved))
    expect(openFilePath).not.toHaveBeenCalled()
  })

  it('hands a file to the system only when asked while its plugin is off', async () => {
    usePluginPanelsStore.getState().setPlugins([plugin('word', 'disabled', ['.docx'])])
    openCard('off.docx')
    const outside = await screen.findByRole('button', { name: 'Open with default app' })
    expect(openClientFile).not.toHaveBeenCalled()
    expect(openFilePath).not.toHaveBeenCalled()
    fireEvent.click(outside)
    await waitFor(() => expect(openFilePath).toHaveBeenCalledExactlyOnceWith(saved, 'local'))
  })
})

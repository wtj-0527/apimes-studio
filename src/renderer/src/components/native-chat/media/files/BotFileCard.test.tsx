// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { NativeChatLinkClickContext } from '../../links/actions/native-chat-link-click-context'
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

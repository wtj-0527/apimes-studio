// @vitest-environment happy-dom

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  NativeChatFileOpenContext,
  NativeChatLinkClickContext
} from '../../links/actions/native-chat-link-click-context'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { useTabCustomEditor } from '@/store/plugins/file-editors/plugin-custom-editors'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '#shared/orca-profiles/constants'
import { normalizePluginOwnedSettings } from '#shared/plugins/capabilities/plugin-owned-settings'
import type { GlobalSettings } from '#shared/settings/global-settings-types'
import type { PluginHostListEntry } from '#shared/plugins/plugin-list-entry'
import { chatFileCardMenuAt } from './chat-file-card-menu'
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
    chatFileCardMenuAt(screen.getByTestId('bot-file-card'))?.saveAs?.()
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
  const startDownloadedFile = vi.fn()
  const openClientFile = vi.fn()

  function plugin(
    id: string,
    extensions: string[],
    options: { status?: PluginHostListEntry['status']; contentKind?: 'bytes' | 'text' } = {}
  ): PluginHostListEntry {
    const { status = 'idle', contentKind = 'bytes' } = options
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
        { id, title: id, extensions, filenames: [], priority: 'default', contentKind }
      ]
    }
  }
  const setPlugins = (...plugins: PluginHostListEntry[]) =>
    act(() => usePluginPanelsStore.getState().setPlugins(plugins))

  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({ settings: getDefaultSettings('/Users/me') })
    startDownloadedFile.mockResolvedValue({
      canceled: false,
      transferId: 't',
      destinationPath: saved
    })
    vi.stubGlobal('api', {
      fs: {
        startDownloadedFile,
        finishDownloadedFile: async () => ({ canceled: false, destinationPath: saved }),
        appendDownloadedFileChunk: async () => ({ ok: true }),
        cancelDownloadedFile: async () => ({ ok: true })
      },
      shell: { openFilePath, pathExists },
      settings: {
        set: async (updates: Partial<GlobalSettings>) => ({
          ...getDefaultSettings('/Users/me'),
          ...normalizePluginOwnedSettings(updates)
        })
      }
    })
    pathExists.mockResolvedValue(true)
    openFilePath.mockResolvedValue(true)
  })

  /** `elsewhere`: the chat is on another computer, so its files open here read-only. */
  function openCard(path: string, { elsewhere = false } = {}) {
    const target = elsewhere
      ? ({ kind: 'environment', environmentId: 'office' } as const)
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
            openClientFile,
            clientFileReadOnly: () => elsewhere
          }}
        >
          <BotFileCard
            path={path}
            runtimeContext={{ target, worktreeId: null, worktreePath: null }}
          />
        </NativeChatFileOpenContext>
      </TooltipProvider>
    )
    const view = () =>
      fireEvent.click(screen.getByRole('button', { name: `Open: ${path.split(/[\\/]/).at(-1)}` }))
    view()
    return view
  }
  const rows = async () =>
    (await screen.findAllByRole('menuitemradio')).map((row) => row.textContent)
  const pick = async (name: string) =>
    fireEvent.click(await screen.findByRole('menuitemradio', { name }))

  it('opens Office and drawing files in their one plugin, never with the system or as raw text', async () => {
    setPlugins(
      plugin('office', ['.docx', '.docm', '.xlsx', '.pptx']),
      plugin('board', ['.excalidraw', '.excalidraw.md'], { contentKind: 'text' })
    )
    const windowsStore = String.raw`C:\Users\me\agent-session-attachments\0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f`
    for (const path of [
      `${store}/a.docx`,
      `${store}/b.docm`,
      `${store}/c.xlsx`,
      `${store}/d.pptx`,
      `${store}/e.excalidraw`,
      `${store}/e.excalidraw.md`,
      String.raw`${windowsStore}\f.docx`
    ]) {
      openCard(path)
      await waitFor(() => expect(openClientFile).toHaveBeenLastCalledWith(path))
      expect(screen.queryByRole('menu')).toBeNull()
      expect(screen.queryByRole('dialog')).toBeNull()
      cleanup()
    }
    expect(openFilePath).not.toHaveBeenCalled()
  })

  it('asks between two plugins once, then uses the one picked until it goes away', async () => {
    const [office, word] = [plugin('office', ['.docx']), plugin('word', ['.docx'])]
    setPlugins(office, word)
    openCard(`${store}/ask.docx`)
    expect(await rows()).toEqual(['office', 'word', 'Open with default app'])
    expect(openClientFile).not.toHaveBeenCalled()
    await pick('word')
    await waitFor(() => expect(openClientFile).toHaveBeenCalledOnce())
    cleanup()

    const again = openCard(`${store}/later.docx`)
    await waitFor(() => expect(openClientFile).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('menu')).toBeNull()
    // The file's tab, however it was opened, shows the same plugin.
    const tab = renderHook(() =>
      useTabCustomEditor({ id: 't', filePath: '/w/x.docx', mode: 'edit' })
    )
    expect(tab.result.current?.pluginName).toBe('word')

    setPlugins(office)
    expect(tab.result.current?.pluginName).toBe('office')
    again()
    await waitFor(() => expect(openClientFile).toHaveBeenCalledTimes(3))

    setPlugins(office, plugin('writer', ['.docx']))
    again()
    expect(await rows()).toEqual(['office', 'writer', 'Open with default app'])
  })

  it('leaves the file list on its default order until a plugin is picked', async () => {
    setPlugins(plugin('word', ['.docx']), plugin('office', ['.docx']))
    const tab = renderHook(() =>
      useTabCustomEditor({ id: 't', filePath: '/w/x.docx', mode: 'edit' })
    )
    expect(tab.result.current?.pluginName).toBe('office')
  })

  it('remembers the default app, and changes to a plugin from the right-click menu', async () => {
    setPlugins(plugin('office', ['.docx']), plugin('word', ['.docx']))
    const again = openCard(`${store}/system.docx`)
    await pick('Open with default app')
    await waitFor(() => expect(openFilePath).toHaveBeenCalledExactlyOnceWith(saved, 'local'))
    again()
    await waitFor(() => expect(openFilePath).toHaveBeenCalledTimes(2))
    expect(openClientFile).not.toHaveBeenCalled()

    const menu = chatFileCardMenuAt(screen.getByTestId('bot-file-card'))?.openWith()
    expect(menu?.openWith.choice).toBe('system')
    menu?.pick('acme.word/word')
    await waitFor(() => expect(openClientFile).toHaveBeenCalledOnce())
    expect(
      chatFileCardMenuAt(screen.getByTestId('bot-file-card'))?.openWith()?.openWith.choice
    ).toBe('acme.word/word')
  })

  it('changes the whole format back once its plugins are off', async () => {
    useAppStore.setState({
      settings: {
        ...getDefaultSettings('/Users/me'),
        pluginFileOpenChoices: { '.excalidraw': 'system' }
      }
    })
    setPlugins()
    openCard(`${store}/off.excalidraw`)
    await waitFor(() => expect(openFilePath).toHaveBeenCalledOnce())
    chatFileCardMenuAt(screen.getByTestId('bot-file-card'))?.openWith()?.pick('source')
    await waitFor(() =>
      expect(useAppStore.getState().settings?.pluginFileOpenChoices).toEqual({
        '.excalidraw': 'source'
      })
    )
  })

  it('previews a remote drawing in one click, since its plugin cannot show a read-only tab', async () => {
    setPlugins(
      plugin('board', ['.excalidraw', '.excalidraw.svg'], { contentKind: 'text' }),
      plugin('word', ['.docx'])
    )
    for (const name of ['plan.excalidraw', 'plan.excalidraw.svg']) {
      openCard(`${store}/${name}`, { elsewhere: true })
      expect(await screen.findByRole('dialog')).toBeTruthy()
      expect(chatFileCardMenuAt(screen.getByTestId('bot-file-card'))?.openWith()).toBeNull()
      cleanup()
    }
    expect(startDownloadedFile).not.toHaveBeenCalled()

    openCard(`${store}/remote.docx`, { elsewhere: true })
    await waitFor(() => expect(openClientFile).toHaveBeenCalledExactlyOnceWith(saved))
  })

  it('keeps the built-in preview for pictures and PDFs until a plugin is picked', async () => {
    setPlugins(plugin('viewer', ['.pdf', '.png']))
    openCard(`${store}/scan.pdf`)
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(openClientFile).not.toHaveBeenCalled()
    const menu = chatFileCardMenuAt(screen.getByTestId('bot-file-card'))?.openWith()
    expect(menu?.openWith).toMatchObject({ builtIn: true, editors: [{ pluginName: 'viewer' }] })
    menu?.pick('acme.viewer/viewer')
    await waitFor(() => expect(openClientFile).toHaveBeenCalledOnce())
  })

  it('goes back to the original, or saves again, once the saved copy was moved away', async () => {
    setPlugins(plugin('word', ['.docx']))
    for (const elsewhere of [false, true]) {
      vi.clearAllMocks()
      pathExists.mockResolvedValue(true)
      const path = `${store}/moved-${elsewhere}.docx`
      const again = openCard(path, { elsewhere })
      await waitFor(() => expect(openClientFile).toHaveBeenCalledOnce())
      if (!elsewhere) {
        fireEvent.click(screen.getByRole('button', { name: /^Download: / }))
      }
      await screen.findByRole('button', { name: /^Open folder: / })
      pathExists.mockResolvedValue(false)
      again()
      await waitFor(() => expect(openClientFile).toHaveBeenCalledTimes(2))
      expect(openClientFile).toHaveBeenLastCalledWith(elsewhere ? saved : path)
      expect(startDownloadedFile).toHaveBeenCalledTimes(elsewhere ? 2 : 1)
      cleanup()
    }
  })

  it('says why no plugin opened a file, and stops saying it once one can', async () => {
    setPlugins(plugin('word', ['.docx'], { status: 'disabled' }))
    openCard(`${store}/off.docx`)
    const outside = await screen.findByRole('button', { name: 'Open with default app' })
    expect(openClientFile).not.toHaveBeenCalled()
    expect(openFilePath).not.toHaveBeenCalled()
    fireEvent.click(outside)
    await waitFor(() => expect(openFilePath).toHaveBeenCalledExactlyOnceWith(saved, 'local'))

    act(() => usePluginPanelsStore.setState({ plugins: [], fetchStatus: 'error' }))
    expect(screen.getByRole('status').textContent).toContain('Couldn’t load your plugins')
    setPlugins(plugin('word', ['.docx']))
    expect(screen.queryByRole('status')).toBeNull()
  })
})

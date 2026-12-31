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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatFileOpenContext } from '../../links/actions/native-chat-link-click-context'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { useTabCustomEditor } from '@/store/plugins/file-editors/plugin-custom-editors'
import type { PluginHostListEntry } from '#shared/plugins/plugin-list-entry'
import { chatFileCardMenuAt } from './chat-file-card-menu'
import { BotFileCard } from './BotFileCard'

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
    startDownloadedFile.mockResolvedValue({
      canceled: false,
      transferId: 't',
      destinationPath: saved
    })
    vi.stubGlobal('api', {
      fs: {
        isChatAttachmentStoreFile: async () => true,
        startDownloadedFile,
        finishDownloadedFile: async () => ({ canceled: false, destinationPath: saved }),
        appendDownloadedFileChunk: async () => ({ ok: true }),
        cancelDownloadedFile: async () => ({ ok: true })
      },
      shell: { openFilePath, pathExists }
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
            openChatFile: vi.fn(),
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
  const rows = async () => (await screen.findAllByRole('menuitem')).map((row) => row.textContent)
  const pick = async (name: string) =>
    fireEvent.click(await screen.findByRole('menuitem', { name }))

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
      await waitFor(() => expect(openClientFile).toHaveBeenLastCalledWith(path, undefined))
      expect(screen.queryByRole('menu')).toBeNull()
      expect(screen.queryByRole('dialog')).toBeNull()
      cleanup()
    }
    expect(openFilePath).not.toHaveBeenCalled()
  })

  it('asks between two plugins on every open, in any preview kind', async () => {
    setPlugins(
      plugin('office', ['.docx', '.pdf', '.excalidraw']),
      plugin('word', ['.docx', '.pdf', '.excalidraw'])
    )
    for (const [name, builtIn] of [
      ['ask.docx', null],
      ['scan.pdf', 'Built-in preview'],
      ['plan.excalidraw', 'Built-in editor']
    ] as const) {
      vi.clearAllMocks()
      const path = `${store}/${name}`
      const offered = ['office', 'word', ...(builtIn ? [builtIn] : []), 'Open with default app']
      const again = openCard(path)
      expect(await rows()).toEqual(offered)
      expect(openClientFile).not.toHaveBeenCalled()
      await pick('word')
      await waitFor(() => expect(openClientFile).toHaveBeenLastCalledWith(path, 'acme.word/word'))
      again()
      expect(await rows()).toEqual(offered)
      expect(openClientFile).toHaveBeenCalledOnce()
      cleanup()
    }
  })

  it('shows a tab nothing was picked for in the first plugin by default order', async () => {
    setPlugins(plugin('word', ['.docx']), plugin('office', ['.docx']))
    const tab = renderHook(() =>
      useTabCustomEditor({ id: 't', filePath: '/w/x.docx', mode: 'edit' })
    )
    expect(tab.result.current?.pluginName).toBe('office')
  })

  it('opens with a right-click pick this time only', async () => {
    setPlugins(plugin('viewer', ['.pdf']))
    const path = `${store}/once.pdf`
    const again = openCard(path)
    expect(await screen.findByRole('dialog')).toBeTruthy()
    chatFileCardMenuAt(screen.getByTestId('bot-file-card'))?.openWith()?.pick('acme.viewer/viewer')
    await waitFor(() =>
      expect(openClientFile).toHaveBeenCalledExactlyOnceWith(path, 'acme.viewer/viewer')
    )
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    again()
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(openClientFile).toHaveBeenCalledOnce()
  })

  it('previews a remote drawing in one click, since its plugin cannot show a read-only tab', async () => {
    setPlugins(
      plugin('board', ['.excalidraw', '.excalidraw.svg'], { contentKind: 'text' }),
      plugin('word', ['.docx'])
    )
    for (const name of ['plan.excalidraw', 'plan.excalidraw.svg']) {
      openCard(`${store}/${name}`, { elsewhere: true })
      expect(await screen.findByRole('dialog')).toBeTruthy()
      const offered = chatFileCardMenuAt(screen.getByTestId('bot-file-card'))?.openWith()
      expect(offered?.openWith.editors).toEqual([])
      cleanup()
    }
    expect(startDownloadedFile).not.toHaveBeenCalled()

    openCard(`${store}/remote.docx`, { elsewhere: true })
    await waitFor(() => expect(openClientFile).toHaveBeenCalledExactlyOnceWith(saved, undefined))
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

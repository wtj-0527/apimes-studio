// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { NativeChatLinkClickContext } from '../../links/actions/native-chat-link-click-context'
import { BotFileCard, BotFileCardView } from './BotFileCard'
import type { BotFileDownloadState } from './bot-file-download-store'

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
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  expect(onLinkClick).toHaveBeenNthCalledWith(2, expect.anything(), href)
  expect(screen.queryByRole('dialog')).toBeNull()

  rerender(card)
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Copy contents' })).toBeTruthy()
})

function renderCard(state: BotFileDownloadState, onOpen: (() => void) | null = null) {
  const actions = { onStart: vi.fn(), onCancel: vi.fn(), onOpen }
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

    const onOpen = vi.fn()
    renderCard({ status: 'done', savedPath: '/Downloads/quarterly-report-final.zip' }, onOpen)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(onOpen).toHaveBeenCalledOnce()
  })
})

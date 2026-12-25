import { expect, it } from 'vitest'
import { petDragged } from './desktop-pet'
import {
  allowedReply,
  chatBounds,
  dockSide,
  petClick,
  createChatSelection,
  submitKey,
  type ChatRow
} from './pet-chat'

const recent: ChatRow = {
  paneKey: 'current',
  worktreeId: 'folder',
  title: 'Notes',
  updated: 20,
  working: true,
  waiting: false,
  writable: true,
  text: '',
  preview: '',
  tool: false
}
const waiting = { ...recent, paneKey: 'question', updated: 10, waiting: true }
it('never treats a drag or its release as the second click', () => {
  const origin = { x: 18, y: 24 }
  expect(petClick(undefined, origin, false)).toBe('single')
  expect(petClick(origin, { x: 20, y: 26 }, false)).toBe('double')
  expect(petClick(origin, origin, petDragged(origin, { x: 21, y: 28 }))).toBe('drag')
})
it('docks at a side Dock but leaves an overlapping monitor seam traversable', () => {
  const left = {
    bounds: { x: -1280, y: 0, width: 1280, height: 800 },
    workArea: { x: -1200, y: 24, width: 1200, height: 776 }
  }
  const right = {
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 24, width: 1440, height: 876 }
  }
  const pet = { x: -1200, y: 650, width: 150, height: 150 }
  expect(dockSide(pet, left, [left, right])).toBe('left')
  expect(dockSide({ ...pet, x: -150 }, left, [left, right])).toBeUndefined()
  expect(dockSide({ ...pet, x: -150 }, left, [left])).toBe('right')
  expect(dockSide({ ...pet, x: -400 }, left, [left])).toBeUndefined()
  expect(chatBounds(pet, left.workArea, 510)).toEqual({ x: -1046, y: 364, width: 356, height: 436 })
  expect(chatBounds({ ...pet, x: -150, y: 24 }, left.workArea, 280)).toEqual({
    x: -510,
    y: 24,
    width: 356,
    height: 280
  })
})
it('holds the open conversation across activity and attention until it disappears', () => {
  const view = createChatSelection()
  const other = { ...waiting, waiting: false }
  expect(view.update([recent, other]).row?.paneKey).toBe('current')
  expect(view.update([{ ...other, updated: 30 }, recent]).row?.paneKey).toBe('current')
  expect(view.update([{ ...recent, updated: 40 }, other]).row?.paneKey).toBe('current')
  const next = view.update([{ ...waiting, updated: 50 }, recent])
  expect(next.row?.paneKey).toBe('current')
  expect(next.otherWaiting).toBe(true)
  expect(view.update([waiting]).row?.paneKey).toBe('question')
  expect(view.update([recent, other]).row?.paneKey).toBe('question')
})
it('selects again on opening unless a manual choice or draft survives', () => {
  const view = createChatSelection()
  view.update([recent])
  view.open()
  expect(view.update([recent, waiting]).row?.paneKey).toBe('question')
  view.choose('current')
  const chosen = view.update([recent, waiting])
  expect(chosen.choice).toBe('current')
  view.open({ choice: chosen.choice, drafts: {} })
  expect(view.update([recent, waiting]).row?.paneKey).toBe('current')
  view.open({ editing: 'current', drafts: { current: { text: 'draft' } } })
  expect(view.update([recent, waiting]).row?.paneKey).toBe('current')
  view.open()
  expect(view.update([recent, waiting]).otherWaiting).toBe(false)
})
it('excludes IME confirmation and line breaks from submission', () => {
  const enter = { key: 'Enter', isComposing: false, keyCode: 13, shiftKey: false }
  expect(submitKey(enter)).toBe(true)
  expect(submitKey({ ...enter, keyCode: 229 })).toBe(false)
  expect(submitKey({ ...enter, isComposing: true })).toBe(false)
  expect(submitKey({ ...enter, shiftKey: true })).toBe(false)
})
it('denies unknown, read-only, approval and command destinations at the reply boundary', () => {
  const rows = [recent, waiting, { ...recent, paneKey: 'terminal', writable: false }]
  const reply = { paneKey: 'current', text: 'Continue' }
  expect(allowedReply(rows, reply)?.worktreeId).toBe('folder')
  for (const paneKey of ['other', 'question', 'terminal']) {
    expect(allowedReply(rows, { ...reply, paneKey })).toBeUndefined()
  }
  expect(allowedReply(rows, { ...reply, text: '  /run' })).toBeUndefined()
  expect(allowedReply(rows, { ...reply, text: '@agent' })).toBeUndefined()
})

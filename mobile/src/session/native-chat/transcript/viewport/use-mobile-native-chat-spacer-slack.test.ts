// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../../../src/shared/native-chat/native-chat-types'
import { mobileNativeChatRowId } from './mobile-native-chat-reading-place'
import { createRowHeightsState } from './mobile-native-chat-row-heights'
import { stepMobileNativeChatWindow, sumBottomSpacerHeight } from './mobile-native-chat-windowing'
import { createMobileNativeChatSpacerSlack } from './use-mobile-native-chat-spacer-slack'

/** Rows and the spacer below them; a drawn row takes its 100px estimate out of the spacer. */
function chat(undrawn: number) {
  const box = document.createElement('div')
  let spacer = undrawn * 100
  const heights = new Map<Element, number>()
  const bottomOf = (row: Element) => {
    let y = 0
    for (const child of box.children) {
      y += heights.get(child)!
      if (child === row) {
        break
      }
    }
    return y
  }
  const draw = (height: number) => {
    const row = document.createElement('div')
    heights.set(row, height)
    row.getBoundingClientRect = () => new DOMRect(0, 0, 320, bottomOf(row))
    box.append(row)
  }
  box.getBoundingClientRect = () => new DOMRect(0, 0, 320, bottomOf(box.lastElementChild!))
  draw(300)
  const reading = box.firstElementChild!
  const slack = createMobileNativeChatSpacerSlack()
  slack.layout(box, spacer, true)
  // The scroll is measured from the end, so this is what keeps the reader's row still.
  const belowReader = () =>
    bottomOf(box.lastElementChild!) -
    bottomOf(reading) +
    (Number.parseFloat(box.style.marginBottom) || 0) +
    spacer
  return {
    slack,
    drawNext: (height: number) => {
      const before = belowReader()
      draw(height)
      spacer -= 100
      slack.reserve(spacer)
      // Any shorter, even before the row is measured, and the browser clamps a reader near the top.
      expect(belowReader()).toBeGreaterThanOrEqual(before)
      return slack.layout(box, spacer, true)
    },
    belowReader
  }
}

it('keeps the height below a moving reader while drawn rows differ from their estimates', () => {
  const { slack, drawNext, belowReader } = chat(4)
  expect(drawNext(260)).toBe(false)
  expect(belowReader()).toBe(400)
  expect(drawNext(30)).toBe(false)
  expect(belowReader()).toBe(400)
  // 150px more than the spacer has left: the scroll has to move instead.
  expect(drawNext(240)).toBe(true)
  expect(belowReader()).toBe(260 + 30 + 240 + 100)

  expect(drawNext(20)).toBe(false)
  expect(belowReader()).toBe(260 + 30 + 240 + 100)
  // All rows are drawn, so the 80px left below them is past the chat's real end.
  let scrollTop = -81
  // A pinned message's room keeps the chat at least 600px tall.
  const s = {
    get scrollTop() {
      return scrollTop
    },
    set scrollTop(to) {
      scrollTop = to
    },
    get scrollHeight() {
      return Math.max(600, belowReader())
    }
  }
  const write = (_: typeof s, to: number) => {
    scrollTop = Math.min(0, to)
  }
  slack.landAtEnd(s, write)
  expect(scrollTop).toBe(-81)
  scrollTop = -80
  slack.landAtEnd(s, write)
  expect(belowReader()).toBe(260 + 30 + 240 + 20)
  // 630px became 600px, not 550px: the reader is still 50px from the end.
  expect(scrollTop).toBe(-50)
})

it('cuts rows below a fast scroll without moving the reader when some of them draw nothing', () => {
  const VIEW = 600
  const heightOf = (at: number) => (at % 3 === 1 ? 0 : 90)
  const rows = Array.from({ length: 120 }, (_, at): NativeChatMessage => ({
    id: `row-${at}`,
    role: 'assistant',
    blocks: [],
    timestamp: at,
    source: 'hook'
  }))
  const keys = rows.map((row) => row.id)
  const indexOf = new Map(keys.map((key, at) => [key, at]))
  const rowHeights = createRowHeightsState('chat', 'layout')
  const below = (from: number, to: number) =>
    rows.slice(from, to).reduce((sum, _row, at) => sum + heightOf(from + at), 0)
  // The reader is at row 20 of 120, scrolling up.
  const topOf = (at: number) => (at < 20 ? -below(at, 20) : below(20, at))
  const step = (last: number) => {
    const scroller = document.createElement('div')
    const box = document.createElement('div')
    box.setAttribute('data-chat-rows', '')
    box.getBoundingClientRect = () => new DOMRect(0, topOf(0), 320, below(0, last))
    rows.slice(0, last).forEach((row, at) => {
      const node = document.createElement('div')
      node.setAttribute('data-testid', mobileNativeChatRowId(row.id))
      node.getBoundingClientRect = () => new DOMRect(0, topOf(at), 320, heightOf(at))
      box.append(node)
    })
    scroller.append(box)
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 320, VIEW)
    Object.defineProperty(scroller, 'clientHeight', { value: VIEW })
    const motion = { scope: 'chat', top: 0, dir: 'up' as const, width: 320 }
    const cur = { first: 0, last, opening: 96, rows, keys, indexOf, rowHeights }
    return stepMobileNativeChatWindow(scroller, cur, false, motion, false).nextLast
  }
  const last = step(rows.length)
  expect(last).toBeLessThan(rows.length)
  expect(sumBottomSpacerHeight(keys, rows, last, rowHeights)).toBe(below(last, rows.length))
  // Drawing them again is what pulled the reader back.
  expect(step(last)).toBe(last)
})

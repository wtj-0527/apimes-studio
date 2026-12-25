import { expect, it } from 'vitest'
import { shareBottomPadding } from './share-keyboard'

it('reserves only the uncovered keyboard area through resize, rotation and dismissal', () => {
  expect(shareBottomPadding(800, 800, 340, 24)).toBe(364)
  expect(shareBottomPadding(800, 600, 340, 24)).toBe(164)
  expect(shareBottomPadding(800, 436, 340, 24)).toBe(0)
  expect(shareBottomPadding(640, 640, 410, 48)).toBe(458)
  expect(shareBottomPadding(360, 360, 210, 0)).toBe(210)
  expect(shareBottomPadding(800, 800, 0, 24)).toBe(24)
})

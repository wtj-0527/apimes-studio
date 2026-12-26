import { expect, it } from 'vitest'
import {
  makeAutomation,
  makeAutomationListRow,
  makeBotAutomation
} from '../automations-page-fixtures'
import { firedWaitIds, pendingAutomationList } from '../hosts/automation-fired-waits'
import { resolveAutomationListEmptyState } from './automation-list-empty-state'
import { groupAutomationListItems } from './automation-list-groups'
import {
  buildAutomationListSearchRows,
  buildAutomationSearchRowSources,
  matchAutomationListSearchRowKeys
} from './automation-list-search-rows'
import {
  automationMenuMode,
  buildAutomationListViewItems,
  EMPTY_AUTOMATION_LIST_FILTER,
  filterAutomationListRows,
  listedAutomationRows
} from './automation-list-view'

const reminder = makeBotAutomation(
  {},
  { id: 'wait', name: 'Release follow-up', once: { by: 9000 } }
)
const waiting = makeAutomationListRow({ key: 'waiting', automation: reminder })

it('keeps a claimed wait out of the list during cleanup without hiding a same-ID wait on another host', () => {
  const response = { firedWaits: ['wait'] }
  const fired = { ...waiting, key: 'other', firedWait: firedWaitIds(response).has(reminder.id) }
  const recurring = makeAutomationListRow({ key: 'active' })
  const paused = makeAutomationListRow({
    key: 'paused',
    automation: makeAutomation({ enabled: false })
  })
  expect(pendingAutomationList([reminder, recurring.automation], response)).toEqual([
    recurring.automation
  ])
  const rows = listedAutomationRows([waiting, paused, fired, recurring])
  const items = buildAutomationListViewItems({ rows, externalEntries: [] })
  const groups = groupAutomationListItems(items, () => false)
  expect(
    groups.map((group) => [group.id, group.collapsed, group.items.map((item) => item.id)])
  ).toEqual([
    ['active', false, ['active']],
    ['paused', false, ['paused']],
    ['reminders', true, ['waiting']]
  ])
  expect(automationMenuMode(reminder)).toBe('delete-only')
  expect(automationMenuMode(recurring.automation)).toBe('full')
})

it('counts folded waits, applies filters and reveals search matches without changing the saved expansion', () => {
  const rows = listedAutomationRows([waiting])
  expect(
    resolveAutomationListEmptyState({
      resolution: {
        effective: { kind: 'all' },
        entry: null,
        status: 'all',
        announceFallback: false
      },
      hostRowCount: rows.length,
      visibleRowCount: rows.length,
      searchActive: false
    }).kind
  ).toBe('rows')
  expect(
    filterAutomationListRows(rows, { ...EMPTY_AUTOMATION_LIST_FILTER, status: 'paused' })
  ).toEqual([])
  const index = buildAutomationListSearchRows(
    buildAutomationSearchRowSources(rows, { repoMap: new Map() })
  )
  const matches = matchAutomationListSearchRowKeys(index, 'release')
  expect(matches).toEqual(['waiting'])
  const items = buildAutomationListViewItems({
    rows: rows.filter((row) => matches.includes(row.key)),
    externalEntries: []
  })
  const collapsed = (expanded: boolean, search: boolean) =>
    groupAutomationListItems(items, () => true, expanded, search)[0]?.collapsed
  expect([collapsed(false, true), collapsed(false, false), collapsed(true, false)]).toEqual([
    false,
    true,
    false
  ])
})

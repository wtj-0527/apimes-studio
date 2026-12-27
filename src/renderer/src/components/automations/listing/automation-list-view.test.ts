import { expect, it } from 'vitest'
import { summarizeAutomationRunUsage } from '../../../../../shared/automations/history/automation-usage-summary'
import {
  makeAutomation,
  makeAutomationListRow,
  makeBotAutomation
} from '../automations-page-fixtures'
import { firedWaitIds, pendingAutomationList } from '../hosts/automation-fired-waits'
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
  listedAutomationRows,
  sortAutomationListViewItems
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
  const rows = listedAutomationRows([waiting, paused, fired, recurring], 8000)
  const items = buildAutomationListViewItems({ rows, externalEntries: [] })
  const groups = groupAutomationListItems(items, () => false)
  expect(groups.map((group) => [group.id, group.items.map((item) => item.id)])).toEqual([
    ['active', ['waiting', 'active']],
    ['paused', ['paused']]
  ])
  expect(automationMenuMode(reminder)).toBe('delete-only')
  expect(automationMenuMode(recurring.automation)).toBe('full')
})

it('drops a wait once its time passes, but keeps one the host could not start', () => {
  const refused = makeAutomationListRow({
    key: 'refused',
    automation: reminder,
    usageSummary: { ...summarizeAutomationRunUsage([]), lastRunStatus: 'skipped_unavailable' }
  })
  const eventOnly = makeAutomationListRow({
    key: 'event-only',
    automation: makeBotAutomation({}, { id: 'event-only', once: {} })
  })
  const keys = (now: number) =>
    listedAutomationRows([waiting, refused, eventOnly], now).map((row) => row.key)
  expect(keys(8999)).toEqual(['waiting', 'refused', 'event-only'])
  expect(keys(9000)).toEqual(['refused', 'event-only'])
  expect(keys(8 * 24 * 60 * 60 * 1000)).toEqual(['refused'])
})

it('filters, searches and sorts waits with the other automations', () => {
  const rows = listedAutomationRows([waiting, makeAutomationListRow({ key: 'active' })], 8000)
  expect(
    filterAutomationListRows(rows, { ...EMPTY_AUTOMATION_LIST_FILTER, status: 'paused' })
  ).toEqual([])
  expect(
    filterAutomationListRows(rows, { ...EMPTY_AUTOMATION_LIST_FILTER, status: 'enabled' })
  ).toHaveLength(2)
  const index = buildAutomationListSearchRows(
    buildAutomationSearchRowSources(rows, { repoMap: new Map() })
  )
  expect(matchAutomationListSearchRowKeys(index, 'release')).toEqual(['waiting'])
  const items = buildAutomationListViewItems({ rows, externalEntries: [] })
  const sorted = sortAutomationListViewItems(items, { field: 'name', direction: 'asc' }, 'en')
  expect(groupAutomationListItems(sorted, () => false)[0]?.items.map((item) => item.name)).toEqual([
    'Nightly',
    'Release follow-up'
  ])
})

import { expect, it } from 'vitest'
import { snapshotJSON } from './share-snapshot'

it('adds presentation order to an old share directory without changing the default target or cached rows', () => {
  const hosts = [
    { id: 'a', name: 'A', updated: 0, rows: [] },
    { id: 'b', name: 'B', updated: 0, rows: [] }
  ]
  const old =
    '{"version":2,"hosts":[{"id":"a","name":"A","updated":1,"rows":[{"key":"home-a","home":true}]},{"id":"b","name":"B","updated":2,"rows":[{"key":"home-b","home":true}]}]}'
  expect(snapshotJSON(hosts, old)).toBe(old)
  const next = snapshotJSON(
    hosts.map((host, i) => ({ ...host, displayIndex: 1 - i })),
    old
  )
  expect(JSON.parse(next).hosts).toEqual([
    { id: 'a', name: 'A', updated: 1, rows: [{ key: 'home-a', home: true }], displayIndex: 1 },
    { id: 'b', name: 'B', updated: 2, rows: [{ key: 'home-b', home: true }], displayIndex: 0 }
  ])
  expect(snapshotJSON(hosts, next)).toBe(next)
})

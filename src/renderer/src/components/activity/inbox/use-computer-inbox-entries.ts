import {
  orderActivityInboxEntries,
  sameActivityInboxRanks,
  type ActivityInboxRanks
} from './activity-inbox-order'
import { useEffect, useMemo } from 'react'
import { useComputerFilter } from '../../sidebar/chrome/ComputerFilterPill'
import type { ActivityInboxEntry } from './activity-inbox-entries'
import { getWorktreeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
export function useComputerInboxEntries(
  all: ActivityInboxEntry[],
  committedRanks: ActivityInboxRanks,
  setCommittedRanks: (ranks: ActivityInboxRanks) => void
) {
  // On every entry, filtered or not, so a filter or search never drops a row's group.
  const ordering = useMemo(
    () => orderActivityInboxEntries(committedRanks, all),
    [committedRanks, all]
  )
  useEffect(() => {
    // Only a change commits: committing equal ranks would render again for nothing.
    if (!sameActivityInboxRanks(committedRanks, ordering.ranks)) {
      setCommittedRanks(ordering.ranks)
    }
  }, [committedRanks, ordering.ranks, setCommittedRanks])
  const entries = ordering.ordered

  const computer = useComputerFilter(true)
  return useMemo(() => {
    if (!computer) {
      return entries
    }
    const hosts = new Set<string>(computer.ids)
    return entries.filter((entry) => {
      if (entry.kind === 'access') {
        return hosts.has(entry.request.hostId)
      }
      if (entry.kind === 'item') {
        return hosts.has(entry.bot.hostId)
      }
      return hosts.has(
        getWorktreeExecutionHostId(entry.thread.worktree, entry.thread.repo ?? undefined)
      )
    })
  }, [computer, entries])
}

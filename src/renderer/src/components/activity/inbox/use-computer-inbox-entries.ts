import { orderActivityInboxEntries } from './activity-inbox-order'
import { useMemo } from 'react'
import { useComputerFilter } from '../../sidebar/chrome/ComputerFilterPill'
import type { ActivityInboxEntry } from './activity-inbox-entries'
import { getWorktreeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
export function useComputerInboxEntries(all: ActivityInboxEntry[]) {
  const entries = useMemo(() => orderActivityInboxEntries(all), [all])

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

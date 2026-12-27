import { useMemo } from 'react'
import { waitIsOver } from '../../../src/shared/automation-once'
import type { MobileAutomationRow } from './automation-reply-schema'

/** The rows a list shows. A wait that is over stays in the catalog, so its open page still resolves. */
export function useListedAutomationRows(
  rows: MobileAutomationRow[],
  now: number
): MobileAutomationRow[] {
  return useMemo(
    () =>
      rows.filter(
        ({ automation, item, firedWait }) =>
          !waitIsOver(
            automation,
            { fired: firedWait, lastRunStatus: item.usageSummary?.lastRunStatus },
            now
          )
      ),
    [rows, now]
  )
}

import { useCallback } from 'react'
import { takeComputerToAsk } from '../account/computers/repair-computer'
import type { useComputerOpening } from '../account/screens/AccountComputers'
import { useAppScreenFocus } from '../navigation/use-app-screen-focus'

/** Asks the computer another screen left to be asked again, once Home shows. */
export function useComputerToAsk(repair: ReturnType<typeof useComputerOpening>['repair']): void {
  useAppScreenFocus(
    useCallback(() => {
      const computer = takeComputerToAsk()
      if (computer) {
        repair(computer)
      }
    }, [repair])
  )
}

import { createElement, type ReactElement } from 'react'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { createOrcaQueryClient } from '../query/orca-query-client'

export function documentQueryClient() {
  let queryClient: QueryClient | undefined
  return {
    wrap(element: ReactElement): ReactElement {
      queryClient ??= createOrcaQueryClient()
      return createElement(QueryClientProvider, { client: queryClient }, element)
    },
    // A cancelled fetch schedules gc as it settles, and clear() drops the timer.
    async end(): Promise<void> {
      const ended = queryClient
      queryClient = undefined
      await ended?.cancelQueries()
      ended?.clear()
    }
  }
}

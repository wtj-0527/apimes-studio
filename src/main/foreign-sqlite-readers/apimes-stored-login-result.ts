// APIMes fork layer: the worker's answer to "does this CLI database hold a sign-in" (readers/apimes-stored-login.ts),
// read on its own lane beside ForeignSqliteReaderClient's.
import type { WorkerThreadFactory } from '../worker-threads/worker-thread-transport'
import { ForeignSqliteReaderLane } from './foreign-sqlite-reader-lane'

export type ApimesStoredLoginRead = { status: 'found' | 'missing' | 'unreadable' }

export function parseApimesStoredLogin(value: unknown): ApimesStoredLoginRead {
  const status =
    typeof value === 'object' && value !== null && 'status' in value ? value.status : undefined
  return status === 'found' || status === 'missing' ? { status } : { status: 'unreadable' }
}

export function apimesStoredLoginUnreadable(): ApimesStoredLoginRead {
  return { status: 'unreadable' }
}

export function createApimesStoredLoginLane(
  workerFactory: WorkerThreadFactory
): ForeignSqliteReaderLane<ApimesStoredLoginRead> {
  return new ForeignSqliteReaderLane(
    'apimesStoredLogin',
    parseApimesStoredLogin,
    apimesStoredLoginUnreadable,
    {
      workerFactory,
      log: (message) => console.warn(message),
      // A model listing waits on this read.
      timeoutMs: 10_000,
      idleTeardownMs: 30_000
    }
  )
}

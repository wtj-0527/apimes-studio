// Mes fork layer: the worker's answer to "does this CLI database hold a sign-in" (readers/mes-stored-login.ts),
// read on its own lane beside ForeignSqliteReaderClient's.
import type { WorkerThreadFactory } from '../worker-threads/worker-thread-transport'
import { ForeignSqliteReaderLane } from './foreign-sqlite-reader-lane'

export type MesStoredLoginRead = { status: 'found' | 'missing' | 'unreadable' }

export function parseMesStoredLogin(value: unknown): MesStoredLoginRead {
  const status =
    typeof value === 'object' && value !== null && 'status' in value ? value.status : undefined
  return status === 'found' || status === 'missing' ? { status } : { status: 'unreadable' }
}

export function mesStoredLoginUnreadable(): MesStoredLoginRead {
  return { status: 'unreadable' }
}

export function createMesStoredLoginLane(
  workerFactory: WorkerThreadFactory
): ForeignSqliteReaderLane<MesStoredLoginRead> {
  return new ForeignSqliteReaderLane(
    'mesStoredLogin',
    parseMesStoredLogin,
    mesStoredLoginUnreadable,
    {
      workerFactory,
      log: (message) => console.warn(message),
      // A model listing waits on this read.
      timeoutMs: 10_000,
      idleTeardownMs: 30_000
    }
  )
}

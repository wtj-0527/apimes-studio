import { createHash } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { connect, createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PROBE_TIMEOUT_MS = 1_000

function listen(path: string): Promise<Server | null> {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => socket.destroy())
    server.once('error', (error: NodeJS.ErrnoException) =>
      error.code === 'EADDRINUSE' ? resolve(null) : reject(error)
    )
    server.listen(path, () => {
      server.unref()
      resolve(server)
    })
  })
}

function hasLiveOwner(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(path)
    const answer = (live: boolean): void => {
      socket.destroy()
      resolve(live)
    }
    // A busy owner may be slow to answer; only a refused connection proves it is gone.
    socket.setTimeout(PROBE_TIMEOUT_MS, () => answer(true))
    socket.once('connect', () => answer(true))
    socket.once('error', () => answer(false))
  })
}

/**
 * macOS lets every running copy of APIMes register the same system-wide chord, and one press then
 * fires them all. The copy holding this socket owns the chord; null means another copy does.
 */
export async function lockScreenshotChord(
  accelerator: string,
  directory = tmpdir()
): Promise<(() => void) | null> {
  const id = createHash('sha256').update(accelerator).digest('hex').slice(0, 16)
  const path = join(directory, `apimes-shot-${id}.sock`)
  let server = await listen(path)
  if (!server) {
    if (await hasLiveOwner(path)) {
      return null
    }
    // Left by a copy that crashed.
    await unlink(path).catch(() => {})
    server = await listen(path)
  }
  // Closing removes the socket file.
  return server ? () => void server.close() : null
}

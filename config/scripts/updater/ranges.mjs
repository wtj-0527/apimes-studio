import { createRequire } from 'node:module'
import { createServer, request } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const load = createRequire(import.meta.url)
const updater = createRequire(load.resolve('electron-updater'))
const { GenericDifferentialDownloader } = updater(
  './differentialDownloader/GenericDifferentialDownloader'
)
const { AppUpdater } = updater('./AppUpdater')
const { HttpExecutor, CancellationToken } = updater('builder-util-runtime')

class Executor extends HttpExecutor {
  addTimeOutHandler(req) {
    req.setTimeout(60000, () => req.destroy(new Error('timeout')))
  }
  createRequest(options, callback) {
    const req = request(options, (res) => {
      if (res.statusCode === 302) {
        req.emit('redirect', 302, 'GET', res.headers.location)
      } else {
        callback(res)
      }
    })
    if (options.path.startsWith('/cdn/')) {
      req.on('abort', () => this.aborted.push(options.headers.range))
    }
    return req
  }
}

export async function run({
  count = 313,
  large = false,
  slow = false,
  rtt = slow ? 12.5 : 25,
  rate = 224 * 1024,
  respond,
  checksum,
  installer = false,
  aborted = []
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'update-ranges-'))
  const oldFile = join(dir, 'old'),
    newFile = join(dir, 'new')
  const sizes = Array.from({ length: count * 2 }, (_, i) =>
    i % 2 ? (i % 8 === 1 ? 64 : 9444) : [300, 900, 3000, 10300][(i / 2) % 4]
  )
  if (large) {
    sizes[0] = 5 * 1024 * 1024
  }
  if (slow) {
    for (let i = 0; i < sizes.length; i++) {
      sizes[i] /= 2
    }
  }
  const data = Buffer.concat(sizes.map((size, i) => Buffer.alloc(size, i % 251)))
  writeFileSync(
    oldFile,
    Buffer.concat(sizes.map((size, i) => Buffer.alloc(size, i % 2 ? i % 251 : 255)))
  )
  const map = (old) => ({
    version: '2',
    files: [
      {
        name: 'file',
        offset: 0,
        sizes,
        checksums: sizes.map((_, i) => (old && !(i % 2) ? `old${i}` : String(i)))
      }
    ]
  })
  const token = new CancellationToken()
  const progress = [],
    ranges = [],
    sockets = new Set()
  let redirects = 0,
    active = 0,
    peak = 0
  const feed = createServer((req, res) => {
    sockets.add(req.socket)
    if (req.headers.authorization !== 'Bearer fixture') {
      return res.writeHead(401).end()
    }
    redirects++
    setTimeout(
      () =>
        res
          .writeHead(302, {
            location: `http://127.0.0.1:${server.address().port}/cdn/${redirects}`
          })
          .end(),
      rtt
    )
  })
  const server = createServer((req, res) => {
    sockets.add(req.socket)
    if (req.headers.authorization) {
      return res.writeHead(400).end()
    }
    const [start, end] = req.headers.range.match(/\d+/g).map(Number)
    ranges.push(start)
    peak = Math.max(peak, ++active)
    res.once('close', () => active--)
    const send = () =>
      res
        .writeHead(206, { 'content-range': `bytes ${start}-${end}/${data.length}` })
        .end(data.subarray(start, end + 1))
    if (respond) {
      respond({ req, res, start, end, send, token, ranges, active })
    } else {
      setTimeout(
        send,
        rtt + (slow ? 50 * (1 + (ranges.length % 4)) : 0) + (1000 * (end - start + 1)) / rate
      )
    }
  })
  feed.listen(0, '127.0.0.1')
  await once(feed, 'listening')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = new URL(`http://127.0.0.1:${feed.address().port}/feed`)
  const before = performance.now()
  try {
    const executor = new Executor()
    executor.aborted = aborted
    const info = {
      size: data.length,
      sha512: checksum ?? createHash('sha512').update(data).digest('base64')
    }
    const logger = { info() {}, warn() {}, error() {} }
    const requestHeaders = { Authorization: 'Bearer fixture' }
    if (installer) {
      executor.downloadToBuffer = async (name) => gzipSync(JSON.stringify(map(name === 'old')))
      const provider = { getBlockMapFiles: () => ['old', 'new'], isUseMultipleRangeRequest: false }
      return await AppUpdater.prototype.differentialDownloadInstaller.call(
        {
          app: { version: '1' },
          _logger: logger,
          httpExecutor: executor,
          listenerCount: () => 0,
          downloadedUpdateHelper: { cacheDir: dir, cacheDirForPendingUpdate: join(dir, 'pending') }
        },
        { url, info },
        {
          requestHeaders,
          cancellationToken: token,
          updateInfoAndProvider: { provider, info: { version: '2' } }
        },
        newFile,
        provider,
        'old'
      )
    }
    const downloader = new GenericDifferentialDownloader(info, executor, {
      oldFile,
      newFile,
      newUrl: url,
      logger,
      requestHeaders,
      cancellationToken: token,
      onProgress: (p) => progress.push(p)
    })
    await downloader.download(map(true), map(false))
    assert.deepEqual(readFileSync(newFile), data)
    return {
      ms: Math.round(performance.now() - before),
      redirects,
      peak,
      connections: sockets.size,
      requests: ranges.length,
      progress
    }
  } finally {
    feed.close()
    feed.closeAllConnections()
    server.close()
    server.closeAllConnections()
    rmSync(dir, { recursive: true, force: true })
  }
}
// Run with Node 24 on either dependency version. RTT scales by 10 or 20, with another 1–4 s scaled delay in the second run.
if (import.meta.main) {
  for (const slow of [false, true]) {
    const { progress, ...result } = await run({ slow })
    console.log(result, progress.at(-1))
  }
}

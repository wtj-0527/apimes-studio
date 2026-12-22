import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'

// The DMGs remain sealed until Apple approves them. Only the ZIPs are updater payloads.
export async function prepareUpdater(dir, version) {
  const file = join(dir, version.includes('-') ? 'nightly-mac.yml' : 'latest-mac.yml')
  const manifest = parse(readFileSync(file, 'utf8'))
  if (!version || manifest.version !== version) {
    throw new Error('Wrong Mac updater version')
  }
  const files = []
  for (const arch of ['arm64', 'x64']) {
    const url = `update-macos-${arch}.zip`
    const entry = manifest.files.find((item) => item.url === url)
    const hash = createHash('sha512')
    for await (const bytes of createReadStream(join(dir, url))) {
      hash.update(bytes)
    }
    if (!entry || entry.sha512 !== hash.digest('base64')) {
      throw new Error(`Invalid Mac update payload ${url}`)
    }
    files.push(entry)
  }
  writeFileSync(
    file,
    stringify({ ...manifest, files, path: files[1].url, sha512: files[1].sha512 })
  )
}
if (process.argv[2] === '--prepare') {
  await prepareUpdater('dist/updater', process.env.APIMES_VERSION)
}

// APIMes Studio release (APIMes fork layer): records the SHA-256 of each packaged app.asar, after
// signing (nothing changes the archive later). The workflow publishes the hashes as
// desktop/<channel>/<version>/integrity.json, and APIMes compares the hash each running app sends
// in its heartbeat against them ("official build" in the admin device list).
const { createHash } = require('node:crypto')
const { createReadStream, existsSync, mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

function resourcesDir(context) {
  return context.electronPlatformName === 'darwin'
    ? join(
        context.appOutDir,
        `${context.packager.appInfo.productFilename}.app`,
        'Contents',
        'Resources'
      )
    : join(context.appOutDir, 'resources')
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
  })
}

/** Writes <outDir>/integrity/asar-<platform>-<arch>.sha256. */
async function recordAsarIntegrity(context, archName) {
  const asar = join(resourcesDir(context), 'app.asar')
  if (!existsSync(asar)) {
    throw new Error(`Missing packaged app.asar: ${asar}`)
  }
  const dir = join(context.outDir, 'integrity')
  mkdirSync(dir, { recursive: true })
  const digest = await sha256File(asar)
  writeFileSync(join(dir, `asar-${context.electronPlatformName}-${archName}.sha256`), `${digest}\n`)
  return digest
}

module.exports = { recordAsarIntegrity, sha256File }

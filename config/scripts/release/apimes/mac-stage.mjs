import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

// R2 shares a public origin. Only authenticated jobs should recover a staged image.
const [mode, input, output] = process.argv.slice(2)
const key = hkdfSync('sha256', process.env.R2_SECRET_ACCESS_KEY, '', 'apimes/mac-stage/v1', 32)
if (mode === 'seal') {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const stream = createWriteStream(output)
  stream.write(iv)
  await pipeline(createReadStream(input), cipher, stream)
  const file = await open(output, 'a')
  await file.write(cipher.getAuthTag())
  await file.close()
} else if (mode === 'open') {
  const file = await open(input)
  const { size } = await file.stat()
  if (size <= 28) {
    throw new Error('Incomplete staged image')
  }
  const iv = Buffer.alloc(12)
  const tag = Buffer.alloc(16)
  await file.read(iv, 0, 12, 0)
  await file.read(tag, 0, 16, size - 16)
  await file.close()
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  await pipeline(
    createReadStream(input, { start: 12, end: size - 17 }),
    decipher,
    createWriteStream(output)
  )
} else {
  throw new Error('Expected seal or open')
}

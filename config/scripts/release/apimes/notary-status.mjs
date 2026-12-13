#!/usr/bin/env node
// APIMes fork layer: reports Apple notarization submissions for apimes-mac-notarize.yml, through the
// Notary API (https://developer.apple.com/documentation/notaryapi) with the App Store Connect team
// key the release already signs with. Ubuntu runners have no notarytool, so this signs its own JWT.
//
// Usage: node notary-status.mjs <submission id>...
// Environment: ASC_KEY_ID, ASC_ISSUER_ID, ASC_API_KEY_P8 (base64 of the .p8 key).
// Prints one JSON object: {"status":"Accepted"|"In Progress"|"Invalid"|"Rejected","submissions":[...]}
// where status is the worst of them. A refused submission's line carries Apple's log.

import { createPrivateKey, sign } from 'node:crypto'

const API = 'https://appstoreconnect.apple.com/notary/v2/submissions'

function env(name) {
  const value = process.env[name]
  if (!value) {
    throw new Error(`Missing ${name}`)
  }
  return value
}

function token() {
  const keyId = env('ASC_KEY_ID')
  const key = createPrivateKey(Buffer.from(env('ASC_API_KEY_P8'), 'base64').toString('utf8'))
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const head = encode({ alg: 'ES256', kid: keyId, typ: 'JWT' })
  const body = encode({
    iss: env('ASC_ISSUER_ID'),
    iat: now,
    exp: now + 900,
    aud: 'appstoreconnect-v1'
  })
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), {
    key,
    dsaEncoding: 'ieee-p1363'
  }).toString('base64url')
  return `${head}.${body}.${signature}`
}

async function getJson(url, headers) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) })
      if (res.ok) {
        return await res.json()
      }
      if (res.status < 500 || attempt >= 4) {
        throw new Error(`${url}: HTTP ${res.status} ${await res.text()}`)
      }
    } catch (error) {
      if (attempt >= 4) {
        throw error
      }
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 5000))
  }
}

// Worst first: one refused submission refuses the build.
const RANK = ['Invalid', 'Rejected', 'In Progress', 'Accepted']

async function main() {
  const ids = process.argv.slice(2)
  if (ids.length === 0 || !ids.every((id) => /^[0-9a-f-]{36}$/.test(id))) {
    throw new Error('usage: notary-status.mjs <submission id>...')
  }
  const headers = { Authorization: `Bearer ${token()}` }
  const submissions = []
  for (const id of ids) {
    const { data } = await getJson(`${API}/${id}`, headers)
    const status = String(data?.attributes?.status ?? '')
    if (!RANK.includes(status)) {
      throw new Error(`Submission ${id} has unknown status '${status}'`)
    }
    const entry = { id, name: data.attributes.name, status }
    if (status === 'Invalid' || status === 'Rejected') {
      const logs = await getJson(`${API}/${id}/logs`, headers)
      const logUrl = logs?.data?.attributes?.developerLogUrl
      if (typeof logUrl === 'string') {
        const res = await fetch(logUrl, { signal: AbortSignal.timeout(30_000) })
        entry.log = res.ok ? await res.json() : `log HTTP ${res.status}`
      }
    }
    submissions.push(entry)
  }
  const status = RANK.find((rank) => submissions.some((entry) => entry.status === rank))
  process.stdout.write(`${JSON.stringify({ status, submissions })}\n`)
}

main().catch((error) => {
  process.stderr.write(`notary-status: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})

import { githubConfig } from './github-config.js'
import { readFileSync } from 'node:fs'
import { createLocalJWKSet } from 'jose'
import { connector } from './server.js'
import { Outbox } from './outbox.js'
const { CONNECTOR_ENABLED, CONNECTOR_DATABASE, CONNECTOR_ISSUER, CONNECTOR_JWKS, PORT } =
  process.env
if (CONNECTOR_ENABLED !== '1' || !CONNECTOR_DATABASE || !CONNECTOR_ISSUER || !CONNECTOR_JWKS) {
  throw new Error('connector disabled or missing configuration')
}
process.umask(0o077)
const db = new Outbox(CONNECTOR_DATABASE, process.env.CONNECTOR_METRICS_ENABLED === '1')
const keys = createLocalJWKSet(JSON.parse(readFileSync(CONNECTOR_JWKS, 'utf8')))
const webhooks =
  process.env.CONNECTOR_WEBHOOKS_ENABLED === '1'
    ? {
        origin: process.env.CONNECTOR_PUBLIC_ORIGIN ?? '',
        key: Buffer.from(process.env.CONNECTOR_WEBHOOK_KEY ?? '', 'hex')
      }
    : undefined
connector(db, CONNECTOR_ISSUER, keys, webhooks, githubConfig()).listen(
  Number(PORT ?? 8787),
  '127.0.0.1'
)

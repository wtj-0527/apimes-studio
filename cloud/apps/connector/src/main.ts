import { githubConfig } from './github-config.js'
import { accountFeatures, telegramConfig } from './account-config.js'
import { readFileSync } from 'node:fs'
import { createLocalJWKSet } from 'jose'
import { connector } from './server.js'
import { Outbox } from './outbox.js'
import { UsageReporter } from './usage-report.js'
const { CONNECTOR_ENABLED, CONNECTOR_DATABASE, CONNECTOR_ISSUER, CONNECTOR_JWKS, PORT } =
  process.env
if (CONNECTOR_ENABLED !== '1' || !CONNECTOR_DATABASE || !CONNECTOR_ISSUER || !CONNECTOR_JWKS) {
  throw new Error('connector disabled or missing configuration')
}
process.umask(0o077)
const purgeDays = Number(process.env.CONNECTOR_PLAN_PURGE_DAYS || 0)
if (!Number.isInteger(purgeDays) || purgeDays < 0) {
  throw new Error('invalid CONNECTOR_PLAN_PURGE_DAYS')
}
const reportSecret = process.env.APIMES_STUDIO_CONNECTOR_REPORT_SECRET ?? ''
const reportUrl = process.env.APIMES_STUDIO_CONNECTOR_REPORT_URL ?? ''
if (reportSecret && !/^https:\/\/|^http:\/\/127\.0\.0\.1[:/]/.test(reportUrl)) {
  throw new Error('invalid APIMES_STUDIO_CONNECTOR_REPORT_URL')
}
const db = new Outbox(
  CONNECTOR_DATABASE,
  process.env.CONNECTOR_METRICS_ENABLED === '1',
  { enforced: process.env.CONNECTOR_PLAN_ENFORCED === '1', purgeDays },
  Boolean(reportSecret)
)
if (reportSecret) {
  new UsageReporter(db, reportUrl, reportSecret).start()
}
const keys = createLocalJWKSet(JSON.parse(readFileSync(CONNECTOR_JWKS, 'utf8')))
const webhooks =
  process.env.CONNECTOR_WEBHOOKS_ENABLED === '1'
    ? {
        origin: process.env.CONNECTOR_PUBLIC_ORIGIN ?? '',
        key: Buffer.from(process.env.CONNECTOR_WEBHOOK_KEY ?? '', 'hex')
      }
    : undefined
connector(
  db,
  CONNECTOR_ISSUER,
  keys,
  webhooks,
  githubConfig(),
  accountFeatures(),
  telegramConfig()
).listen(
  Number(PORT ?? 8787),
  '127.0.0.1'
)

import { openReportJournal } from './accounts/report-journal.js'
import { loadRelayConfig } from './config.js'
import { withForwardedReports } from './forwarder/forwarding.js'
import { readForwardingConfig } from './forwarder/forwarding-config.js'

const setup = readForwardingConfig(process.env)
const journal = openReportJournal(
  withForwardedReports(loadRelayConfig(), setup),
  setup,
  process.env,
  true
)!
console.log(`APIMES_STUDIO_RELAY_JOURNAL_GENERATION=${journal.generation}`)

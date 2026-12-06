import { TUI_AGENT_FAVICON_DOMAINS } from '../../../../shared/agent-launch/catalog/tui-agent-favicon-domains'
import { primaryAgentCatalogEntries } from './agent-catalog-entries-primary'
import { secondaryAgentCatalogEntries } from './agent-catalog-entries-secondary'
import type { AgentCatalogEntry } from './agent-catalog'
import { isApimesHiddenAgent } from '../../../../shared/mes/apimes/apimes-visible-agents'

export function buildAgentCatalogEntries(): AgentCatalogEntry[] {
  // Mes fork layer: agents without APIMes routing are hidden (apimes-visible-agents.ts).
  return [...primaryAgentCatalogEntries(), ...secondaryAgentCatalogEntries()]
    .filter((entry) => !isApimesHiddenAgent(entry.id))
    .map((entry) => {
      const faviconDomain = TUI_AGENT_FAVICON_DOMAINS[entry.id]
      return faviconDomain ? { ...entry, faviconDomain } : entry
    })
}

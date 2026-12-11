// Mes fork layer (docs/mes/FORK.md): the heading over each account's models in the model picker
// (mes-model-sections.ts). Each carries its logo, so the two groups read apart at a glance: APIMes's
// cat, and the agent's own icon and name for its own account's models (王总 12-11).
import type React from 'react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import logo from '../../../../../../../../../resources/logo.svg'
import { isTuiAgent } from '../../../../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { MesModelSection } from './mes-model-sections'

export function MesModelSectionHeading({
  section,
  agent,
  apimesLabel,
  ownLabel
}: {
  section: MesModelSection
  /** The chat's agent; without one, the own account's group keeps the generic label. */
  agent: string | undefined
  apimesLabel: string
  ownLabel: string
}): React.JSX.Element {
  const ownAgent = agent !== undefined && isTuiAgent(agent) ? agent : undefined
  return (
    <div
      className="flex items-center gap-1.5 px-2 pb-1 pt-2 text-xs font-semibold text-foreground"
      data-mes-model-section={section}
    >
      {section === 'apimes' ? (
        <>
          <img src={logo} alt="" aria-hidden className="size-4 rounded-sm" />
          <span>{apimesLabel}</span>
        </>
      ) : ownAgent ? (
        <>
          <AgentIcon agent={ownAgent} size={14} />
          <span>{structuredAgentLabel(ownAgent)}</span>
        </>
      ) : (
        <span>{ownLabel}</span>
      )}
    </div>
  )
}

// APIMes fork layer (docs/apimes/FORK.md): the model picker's two account tabs (apimes-model-sections.ts),
// APIMes on the left and the agent's own account on the right (王总 12-11). Each carries its logo:
// APIMes's cat, and the agent's own icon and name (Claude Code, Codex, DeepSeek Harness, …).
import type React from 'react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { cn } from '@/lib/class-names'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import logo from '../../../../../../../../../resources/logo.svg'
import { isTuiAgent } from '../../../../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { ModelTab as ApimesModelSection } from '../../../../../../../../shared/apimes/apimes/apimes-model-favorites'

const SECTIONS: readonly ApimesModelSection[] = ['apimes', 'own']

export function ApimesModelSectionTabs({
  frequentLabel,
  active,
  onChange,
  agent,
  apimesLabel,
  ownLabel
}: {
  frequentLabel?: string
  active: ApimesModelSection
  onChange: (section: ApimesModelSection) => void
  /** The chat's agent; without one, the own account's tab keeps the generic label. */
  agent: string | undefined
  apimesLabel: string
  ownLabel: string
}): React.JSX.Element {
  const ownAgent = agent !== undefined && isTuiAgent(agent) ? agent : undefined
  const content = (section: ApimesModelSection): React.ReactNode => {
    if (section === 'frequent') {
      return frequentLabel
    }
    if (section === 'apimes') {
      return (
        <>
          <img src={logo} alt="" aria-hidden className="size-4 rounded-sm" />
          <span>{apimesLabel}</span>
        </>
      )
    }
    return ownAgent ? (
      <>
        <AgentIcon agent={ownAgent} size={14} />
        <span className="truncate">{structuredAgentLabel(ownAgent)}</span>
      </>
    ) : (
      <span>{ownLabel}</span>
    )
  }
  const sections: readonly ApimesModelSection[] = frequentLabel
    ? ['frequent', ...SECTIONS]
    : SECTIONS
  return (
    <div role="tablist" className="flex gap-1 border-b border-border/60 p-1">
      {sections.map((section) => (
        <button
          key={section}
          type="button"
          role="tab"
          aria-selected={active === section}
          data-apimes-model-section={section}
          className={cn(
            'flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold transition-colors',
            active === section
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
          )}
          // Keep focus in the search field, as the list's rows do.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChange(section)}
        >
          {content(section)}
        </button>
      ))}
    </div>
  )
}

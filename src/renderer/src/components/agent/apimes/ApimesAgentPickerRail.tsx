// APIMes fork layer (docs/apimes/FORK.md): the launch forms (New bot, Create workspace) pick their agent
// from one "Agent" dropdown over the model list, as the composer's model picker shows one list for
// its chat's agent, instead of Orca's rail of agent icons beside the list. It takes the rail's
// place and props, so the setup pane still portals into it unchanged.
import { useState } from 'react'
import { Check, SquareTerminal } from 'lucide-react'
import { AgentVariantIcon } from '@/components/agent/icons/AgentVariantIcon'
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { AgentPickerAgentRailProps } from '../AgentPickerAgentRail'

type ApimesAgentPickerRailProps = AgentPickerAgentRailProps & {
  paneRef: (node: HTMLElement | null) => void
  searchRef?: (node: HTMLElement | null) => void
  searching?: boolean
  listPx?: number
}

export function ApimesAgentPickerRail({
  paneRef,
  listPx,
  searchRef,
  entries,
  pane,
  blankTerminal,
  onSelect
}: ApimesAgentPickerRailProps): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const current = entries.find((entry) => entry.agent === pane)
  const notInstalled = t('apimes.agentPicker.notInstalled', 'Not installed')
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 px-2 pt-2">
        <span className="text-xs text-muted-foreground">
          {t('apimes.agentPicker.agent', 'Agent')}
        </span>
        <div className="min-w-0 flex-1 rounded-md border border-border">
          <DropdownMenuSub open={open} onOpenChange={setOpen}>
            <DropdownMenuSubTrigger data-apimes-agent-select="">
              {current ? (
                <AgentVariantIcon agent={current.agent} size={16} />
              ) : (
                <SquareTerminal className="size-4" />
              )}
              <span className="truncate">{current?.label ?? blankTerminal?.label}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent scrollable>
              {blankTerminal ? (
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault()
                    setOpen(false)
                    blankTerminal.onSelect()
                  }}
                >
                  <SquareTerminal className="size-4" />
                  {blankTerminal.label}
                  {pane === null ? <Check className="ml-auto size-4" /> : null}
                </DropdownMenuItem>
              ) : null}
              {entries.map((entry) => (
                <DropdownMenuItem
                  key={entry.agent}
                  onSelect={(event) => {
                    // Picking an agent only browses it: the form's own menu stays open on its models.
                    event.preventDefault()
                    setOpen(false)
                    onSelect(entry.agent)
                  }}
                >
                  <AgentVariantIcon agent={entry.agent} size={16} />
                  <span className={entry.surfaces.length === 0 ? 'opacity-60' : undefined}>
                    {entry.label}
                  </span>
                  {entry.surfaces.length === 0 ? (
                    <span className="ml-2 text-xs text-muted-foreground">{notInstalled}</span>
                  ) : null}
                  {entry.agent === pane ? <Check className="ml-auto size-4" /> : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </div>
      </div>
      {searchRef ? <div ref={searchRef} className="shrink-0 px-2 pt-2 pb-1.5" /> : null}
      {/* Keep the portaled list in flow so its rows size the switcher up to the shared cap. */}
      <div
        ref={paneRef}
        style={{ maxHeight: listPx }}
        // The setup panel's surface marker, so portaled model rows keep its flat highlight.
        data-agent-launch-setup=""
        className="mx-2 mb-1.5 flex min-h-18 flex-auto flex-col overflow-hidden rounded-lg bg-muted/55 [&_[cmdk-list]]:max-h-none [&>[cmdk-root]]:h-auto [&>[cmdk-root]]:min-h-0! [&>[cmdk-root]]:flex-auto [&>[cmdk-root]]:overflow-y-auto [&>[cmdk-root]]:scrollbar-sleek"
      />
    </>
  )
}

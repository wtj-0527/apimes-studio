// APIMes fork layer (docs/apimes/FORK.md): the composer's model picker is one searchable model list for
// the chat's agent, with no agent tabs. Its reasoning levels are the picked model's own. With no
// model, it says so and offers what brings models: the agent's own login, and APIMes's sign-in or,
// signed in already, its Token Plan.
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { openApimesSignInSettings } from '@/components/provider-accounts/open-apimes-sign-in-settings'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useApimesModelPickerSetup } from '../../../../host-access/apimes-model-picker-setup'
import { useApimesLaunchAgentSignIn } from '../../../../host-access/apimes-launch-agent-sign-in'
import { useApimesConnected } from '../../../../host-access/use-apimes-connected'
import { apimesAgentWiring } from '../../../../../../../../shared/apimes/apimes/apimes-agent-wiring'
import { APIMES_PURCHASE_URL } from '../../../../../../../../shared/apimes/apimes/apimes-agent-routing'
import type {
  SessionOptionDescriptor,
  SessionOptionsCliUpdate,
  SessionOptionValue
} from '../../../../../../../../shared/native-chat/input/native-chat-session-options'
import { nativeChatSessionOptionActionLabel } from '../../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { sayNativeChatSessionOptionTranslated as say } from '../native-chat-session-option-labels-text'
import { NativeChatModelCombobox } from '../NativeChatModelCombobox'
import { NativeChatSessionOptionRows } from '../NativeChatSessionOptionRows'
import { NativeChatSessionOptionWriteGroup } from '../NativeChatSessionOptionWriteGroup'
import { isApimesForkActive } from '../../../../../../../../shared/branding/apimes-fork-mode'

/** Reasoning, fast mode and service tier sit beside the list; other options stay in the menu. */
function isInlineHarnessOptionRow(descriptor: SessionOptionDescriptor): boolean {
  return (
    (descriptor.category === 'thought_level' && descriptor.kind.type === 'select') ||
    descriptor.id === 'fastMode' ||
    descriptor.id === 'serviceTier'
  )
}

export type ApimesModelPickerProps = {
  agent: string
  /** A model or harness switch is being written. */
  switching: boolean
  model: SessionOptionDescriptor
  modelReason: string | null
  options: readonly SessionOptionDescriptor[]
  pendingIds: ReadonlySet<string>
  cliUpdate?: SessionOptionsCliUpdate
  onSetOption: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void
  onAction: (descriptor: SessionOptionDescriptor) => void
}

export function ApimesNoModels({
  agent,
  onRetry
}: {
  agent: string
  /** The list failed to load: Retry beside the sign-ins. */
  onRetry?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const setup = useApimesModelPickerSetup()
  // Launch pickers have no chat setup: sign in from a terminal of the active workspace instead.
  const launchSignIn = useApimesLaunchAgentSignIn(agent)
  const agentSignIn = setup ? setup.agentSignIn : launchSignIn
  const connected = useApimesConnected()
  // APIMes brings models only to the agents it routes. Signed in with none, the plan is missing.
  const routed = apimesAgentWiring(agent) !== null
  const offerApimes = connected === false && routed
  const offerPlan = connected === true && routed
  return (
    <div className="flex flex-col items-center gap-2 px-3 py-1" data-apimes-no-models="true">
      <span>{t('apimes.modelPicker.empty', 'No models available')}</span>
      {agentSignIn || offerApimes || offerPlan || onRetry ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {agentSignIn ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={agentSignIn.signingIn}
              onClick={agentSignIn.signIn}
            >
              {t('apimes.modelPicker.signInAgent', 'Sign in to {{agent}}', {
                agent: structuredAgentLabel(agent)
              })}
            </Button>
          ) : null}
          {offerApimes ? (
            <Button type="button" size="xs" onClick={openApimesSignInSettings}>
              {t('apimes.apimes.chatSignIn', 'Sign in to APIMes')}
            </Button>
          ) : null}
          {offerPlan ? (
            <Button type="button" size="xs" onClick={() => openAppHttpLink(APIMES_PURCHASE_URL)}>
              {t('apimes.apimes.buyPlan', 'Buy a Token Plan')}
            </Button>
          ) : null}
          {onRetry ? (
            <Button type="button" size="xs" variant="ghost" onClick={onRetry}>
              {t('agentPicker.retryModels', 'Retry')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function ApimesModelPicker({
  agent,
  switching,
  model,
  modelReason,
  options,
  pendingIds,
  cliUpdate,
  onSetOption,
  onAction
}: ApimesModelPickerProps): React.JSX.Element {
  const t = useTranslate()
  const hasModels = model.kind.type === 'select' && model.kind.choices.length > 0
  // Reasoning levels belong to the picked model; without a model there is none to tune.
  const inlineOptions = hasModels ? options.filter(isInlineHarnessOptionRow) : []
  const extraOptions = options.filter((row) => !isInlineHarnessOptionRow(row))
  const shownReason = model.settable ? null : modelReason
  return (
    <div
      className="scrollbar-sleek flex min-h-0 flex-col overflow-y-auto [&_[cmdk-list]]:min-h-18 [&_[cmdk-root]]:min-h-28"
      data-agent-launch-picker="true"
    >
      {model.kind.type === 'select' && !model.action ? (
        <NativeChatModelCombobox
          choices={model.kind.choices}
          currentValue={model.fallbackModel ?? model.kind.currentValue}
          readOnly={!model.settable}
          readOnlyReason={modelReason}
          busy={pendingIds.has(model.id) || switching}
          onSelect={(value) => onSetOption(model, value)}
          cliUpdate={cliUpdate}
          placeholder={t('components.native-chat.composer.searchModels', 'Search models…')}
          empty={<ApimesNoModels agent={agent} />}
          agent={agent}
        />
      ) : (
        <NativeChatSessionOptionWriteGroup
          busy={pendingIds.has(model.id)}
          className="flex flex-col p-1"
        >
          {shownReason ? (
            <div className="px-2 py-1 text-xs text-muted-foreground">{shownReason}</div>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={!model.settable}
            className="w-full justify-start"
            onClick={() => onAction(model)}
          >
            {nativeChatSessionOptionActionLabel(model, say)}
          </Button>
        </NativeChatSessionOptionWriteGroup>
      )}
      {inlineOptions.length > 0 ? (
        <div className="flex min-h-9 min-w-0 shrink-0 items-center border-t border-border px-2.5 py-1.5">
          <div className="min-w-0 flex-1">
            <NativeChatSessionOptionRows
              options={inlineOptions}
              shownReason={shownReason}
              pendingIds={pendingIds}
              divided={false}
              layout="inline"
              onSet={onSetOption}
              onAction={onAction}
            />
          </div>
        </div>
      ) : null}
      {extraOptions.length > 0 ? (
        <NativeChatSessionOptionRows
          options={extraOptions}
          shownReason={shownReason}
          pendingIds={pendingIds}
          onSet={onSetOption}
          onAction={onAction}
        />
      ) : null}
    </div>
  )
}

type HarnessPopoverProps = Omit<ApimesModelPickerProps, 'agent' | 'switching'> & {
  harnessSwitch: { activeAgent: string; switching: boolean }
}

/** The composer's model popover: APIMes's model list, else upstream's agent switcher. */
export function withApimesModelPicker<P extends HarnessPopoverProps>(
  Upstream: (props: P) => React.JSX.Element
): (props: P) => React.JSX.Element {
  return function HarnessPopover(props: P): React.JSX.Element {
    return isApimesForkActive() ? (
      <ApimesModelPicker
        {...props}
        agent={props.harnessSwitch.activeAgent}
        switching={props.harnessSwitch.switching}
      />
    ) : (
      <Upstream {...props} />
    )
  }
}

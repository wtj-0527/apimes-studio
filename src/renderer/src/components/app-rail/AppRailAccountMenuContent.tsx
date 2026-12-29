import { HelpMenuItems, MilestonesMenuItemContent } from '@/components/sidebar/chrome/HelpMenuItems'
import React from 'react'
import { useStudioPlan } from '@/lib/use-studio-plan'
import { connectorPlanDate } from '../bots/connector-plan/connector-plan-copy'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { APIMES_STUDIO_PLAN_URL } from '../../../../shared/apimes/apimes/apimes-agent-routing'
import { CalendarDays, ExternalLink, Loader2, LogIn, LogOut, Settings } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut
} from '@/components/ui/dropdown-menu'
import type {
  HelpMenuController,
  SetupMilestones
} from '@/components/sidebar/chrome/help-menu-controller'
import { signInToAccount } from '@/components/provider-accounts/sign-in-to-account'
import { refocusTriggerIfFocusLost } from './app-rail-menu-focus'
import type { AppRailAccount } from './AppRailAccountMenu'

const ACCOUNT_ACTION_ROW_CLASS = 'min-h-8'

export type AppRailAccountMenuContentProps = {
  account: AppRailAccount | null
  help: HelpMenuController
  milestones: SetupMilestones | null
  settingsActive: boolean
  settingsLabel: string
  onOpenSettings: () => void
  onRequestSignOut: () => void
  triggerRef: React.RefObject<HTMLButtonElement | null>
  viewAtOpenRef: React.RefObject<string | null>
}

export function AppRailAccountMenuContent({
  account,
  help,
  milestones,
  settingsActive,
  settingsLabel,
  onOpenSettings,
  onRequestSignOut,
  triggerRef,
  viewAtOpenRef
}: AppRailAccountMenuContentProps): React.JSX.Element {
  const t = useTranslate()
  const canSignIn = useAppStoreKey(
    'orcaProfileAuthStatus',
    (orcaProfileAuthStatus) => orcaProfileAuthStatus?.configured === true
  )
  const reconnect = useAppStoreKey(
    'orcaProfileAuthStatus',
    (orcaProfileAuthStatus) => orcaProfileAuthStatus?.state === 'reconnect-required'
  )
  const signingIn = useAppStoreKey('orcaProfileSignInProgress', (orcaProfileSignInProgress) =>
    Boolean(orcaProfileSignInProgress)
  )
  const settingsShortcut = useOptionalShortcutLabel('app.settings')

  return (
    <DropdownMenuContent
      side="right"
      align="end"
      sideOffset={8}
      className="w-52 has-[>[data-studio-plan]]:w-64 has-[>[data-studio-plan]]:max-w-(--radix-dropdown-menu-content-available-width)"
      onCloseAutoFocus={(event) => {
        // Why: Settings and Keyboard Shortcuts open the settings page, which focuses its search (or the deep-linked
        // pane). Radix refocuses the trigger in a timeout after closing, which could land after the page's own
        // focus; yielding lets the page keep it.
        if (
          useAppStore.getState().activeView === 'settings' &&
          viewAtOpenRef.current !== 'settings'
        ) {
          event.preventDefault()
        }
        // If nothing took focus a frame later, hand it back to the button: a deep link (Keyboard Shortcuts) turns
        // off the page's search autofocus and its pane takes none, and a click on blank space leaves the body.
        refocusTriggerIfFocusLost(triggerRef.current)
      }}
    >
      {account ? (
        <div className="flex min-w-0 items-center gap-2 px-1.5 py-1.5">
          <span
            aria-hidden
            className={cn(
              'flex shrink-0 items-center justify-center rounded-full bg-foreground/15 font-semibold text-foreground size-5 text-[10px]'
            )}
          >
            {account.initial}
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium" title={account.name}>
              {account.name}
            </div>
            {account.email && account.email !== account.name ? (
              <div className="truncate text-[11px] text-muted-foreground" title={account.email}>
                {account.email}
              </div>
            ) : null}
          </div>
        </div>
      ) : canSignIn ? (
        <DropdownMenuItem disabled={signingIn} onSelect={() => void signInToAccount()}>
          {signingIn ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <LogIn className="size-3.5" />
          )}
          {signingIn
            ? t('auto.components.OrcaSignInProgress.signingIn', 'Signing in…')
            : reconnect
              ? t('auto.components.settings.orcaAccount.signInAgain', 'Sign in again')
              : t('appRail.signIn', 'Sign in')}
        </DropdownMenuItem>
      ) : null}
      {account || canSignIn ? <DropdownMenuSeparator /> : null}
      {account ? <StudioPlanMenuItem /> : null}
      {milestones ? <MilestonesMenuItemContent milestones={milestones} progress="badge" /> : null}
      <DropdownMenuItem
        className={ACCOUNT_ACTION_ROW_CLASS}
        onSelect={onOpenSettings}
        aria-current={settingsActive ? 'page' : undefined}
      >
        <Settings className="size-3.5" />
        {settingsLabel}
        {settingsShortcut ? <DropdownMenuShortcut>{settingsShortcut}</DropdownMenuShortcut> : null}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <HelpMenuItems {...help.itemProps} />
      {account ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem className={ACCOUNT_ACTION_ROW_CLASS} onSelect={onRequestSignOut}>
            <LogOut className="size-3.5" />
            {t('auto.components.settings.orcaAccount.signOut', 'Sign out')}
          </DropdownMenuItem>
        </>
      ) : null}
    </DropdownMenuContent>
  )
}

function StudioPlanMenuItem(): React.JSX.Element | null {
  const t = useTranslate()
  const plan = useStudioPlan()
  if (!plan) {
    return null
  }
  const date = connectorPlanDate(plan.expiresAt)
  const label = plan.expired
    ? t('apimes.studioPlan.menuExpired', 'Studio expired on {{date}}', { date })
    : plan.trial
      ? t('apimes.studioPlan.menuTrial', 'Studio free trial until {{date}}', { date })
      : t('apimes.studioPlan.menuActive', 'Studio valid until {{date}}', { date })
  const [before, after] = label.split(date)
  return (
    <DropdownMenuItem data-studio-plan="" onSelect={() => openAppHttpLink(APIMES_STUDIO_PLAN_URL)}>
      <CalendarDays className="size-3.5" />
      <span
        className={cn(
          'min-w-0 flex-1 whitespace-normal text-balance wrap-anywhere',
          plan.warn && 'text-status-warning-text'
        )}
      >
        {before}
        {after !== undefined ? (
          <span className="inline-block max-w-full truncate align-bottom" title={date}>
            {date}
          </span>
        ) : null}
        {after}
      </span>
      <ExternalLink className="size-3" />
    </DropdownMenuItem>
  )
}

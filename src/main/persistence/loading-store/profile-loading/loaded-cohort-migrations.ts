import { randomUUID } from 'node:crypto'
import {
  isTelemetryInstallId,
  parseOnboardingAgentSurfaceCohort,
  type OnboardingAgentSurfaceCohort
} from '../../../../shared/telemetry/telemetry-settings-types'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import type { ChatUiLaunchTipAudience } from '../../../../shared/feature-education/chat-ui-launch-tip-audience'
import { carriedChatUiLaunchSettings } from '../../../../shared/native-chat/settings/native-chat-providers'
import type { StoreRuntimeState } from '../store-runtime-state'
import { isPlainRecord } from '../../../../shared/validation/plain-record'
import { captureAudience } from './capture-chat-ui-audience'
import * as cohorts from './new-profile-cohort-seeds'
import { migrateAppRailSettings } from '../../../../shared/settings/app-rail-settings'

export class LoadedCohortMigrationOperations {
  constructor(private readonly runtime: Pick<StoreRuntimeState, 'load'>) {}

  /** Freezes each rollout's new-or-existing cohort on first load, before a save makes a fresh install look existing. */
  migrateCohortSeeds(state: PersistedState, fileExistedOnLoad: boolean): PersistedState {
    const existingProfile = fileExistedOnLoad && !cohorts.isTelemetryOnlyProfile(state)
    state = cohorts.withSidebarSectionsIntro(state, existingProfile, this.runtime)
    for (const key of [
      'tabSwitchKeybindingSeed',
      'searchKeybindingSeed',
      'nonMacSearchKeybindingSeed'
    ] as const) {
      const existing = state.settings?.[key]
      if (existing === 'legacy' || existing === 'done') {
        continue
      }
      // Freeze each rollout's cohort before saving makes a fresh install appear existing.
      this.runtime.load.requestSave()
      state = {
        ...state,
        settings: {
          ...state.settings,
          [key]:
            existing === 'pending' || existingProfile
              ? 'legacy'
              : cohorts.NEW_PROFILE_COHORT_SEEDS[key]
        }
      }
    }
    // Not defaults: a writer that spreads defaults into saved settings would turn existing profiles off.
    for (const key of cohorts.EXISTING_PROFILE_ON_COHORT_KEYS) {
      if (typeof state.settings?.[key] !== 'boolean') {
        this.runtime.load.requestSave()
        state = {
          ...state,
          settings: {
            ...state.settings,
            [key]: existingProfile || cohorts.NEW_PROFILE_COHORT_SEEDS[key]
          }
        }
      }
    }
    if (!existingProfile && state.settings?.unifiedSidebarIntro === undefined) {
      this.runtime.load.requestSave()
      state = {
        ...state,
        settings: {
          ...state.settings,
          unifiedSidebarIntro: cohorts.NEW_PROFILE_COHORT_SEEDS.unifiedSidebarIntro
        }
      }
    }
    if (!fileExistedOnLoad) {
      state = {
        ...state,
        settings: { ...state.settings, ...cohorts.ONE_SHOT_MIGRATION_MARKERS.settings },
        ui: { ...state.ui, ...cohorts.ONE_SHOT_MIGRATION_MARKERS.ui }
      }
    }
    if (state.settings?.claudeCodeThemeSyncOffer === undefined) {
      this.runtime.load.requestSave()
      // Why every profile: settings.json is global, so even a fresh profile must not restyle Claude Code unasked.
      state = {
        ...state,
        settings: {
          ...state.settings,
          claudeCodeThemeSync: cohorts.NEW_PROFILE_COHORT_SEEDS.claudeCodeThemeSync,
          claudeCodeThemeSyncOffer: cohorts.NEW_PROFILE_COHORT_SEEDS.claudeCodeThemeSyncOffer
        }
      }
    }
    return state
  }

  /** Reads the retired Chat UI switch from the raw profile, before load strips it. */
  captureChatUiLaunchTipAudience(savedProfile: unknown): ChatUiLaunchTipAudience {
    return captureAudience(savedProfile, this.runtime)
  }

  /** Runs with the audience capture that first records the profile, so it applies once and in the same save. */
  carryChatUiChoices(
    state: PersistedState,
    savedProfile: unknown,
    audience: ChatUiLaunchTipAudience
  ): PersistedState {
    if (
      !isPlainRecord(savedProfile) ||
      savedProfile.chatUiLaunchTipAudience !== undefined ||
      (audience.basis !== 'chat-ui-on' && audience.basis !== 'chat-ui-off')
    ) {
      return state
    }
    const saved = isPlainRecord(savedProfile.settings) ? savedProfile.settings : undefined
    const launchSettings = carriedChatUiLaunchSettings(
      saved?.nativeChatProviders,
      audience.basis === 'chat-ui-on'
    )
    this.runtime.load.requestSave()
    return { ...state, settings: { ...state.settings, ...launchSettings } }
  }

  /** Resume on restart defaults on for new profiles; profiles saved before without a choice keep it off. */
  keepResumeOnRestartOffForExistingProfiles(
    state: PersistedState,
    savedProfile: unknown
  ): PersistedState {
    if (!isPlainRecord(savedProfile)) {
      return state
    }
    const saved = isPlainRecord(savedProfile.settings) ? savedProfile.settings : undefined
    if (typeof saved?.nativeChatResumeWorkOnRestart === 'boolean') {
      return state
    }
    this.runtime.load.requestSave()
    return { ...state, settings: { ...state.settings, nativeChatResumeWorkOnRestart: false } }
  }

  /** New profiles start on Minimal (v2); existing profiles keep Classic or PR focused (v1) until they opt in. */
  seedWorktreeCardStyle(state: PersistedState, savedProfile: unknown): PersistedState {
    if (!isPlainRecord(savedProfile) || cohorts.isTelemetryOnlyProfile(savedProfile)) {
      // Why: a new profile starts on Minimal (v2) with no card-style choice, so there is nothing to try or announce.
      this.runtime.load.requestSave()
      return {
        ...state,
        ui: { ...state.ui, ...cohorts.NEW_PROFILE_UI_SEEDS }
      }
    }
    const saved = isPlainRecord(savedProfile.settings) ? savedProfile.settings : undefined
    const missingStyle = typeof saved?.experimentalNewWorktreeCardStyle !== 'boolean'
    const missingV2 = typeof saved?.experimentalWorktreeCardV2 !== 'boolean'
    if (!missingStyle && !missingV2) {
      return state
    }
    this.runtime.load.requestSave()
    return {
      ...state,
      settings: {
        ...state.settings,
        ...(missingStyle ? { experimentalNewWorktreeCardStyle: false } : {}),
        ...(missingV2 ? { experimentalWorktreeCardV2: false } : {})
      }
    }
  }

  /** New profiles start with the rail, Activity Center and Plugins on. Keep missing choices off for existing profiles. */
  keepAppRailAndActivityCenterOffForExistingProfiles(
    state: PersistedState,
    savedProfile: unknown
  ): PersistedState {
    if (!isPlainRecord(savedProfile) || cohorts.isTelemetryOnlyProfile(savedProfile)) {
      return state
    }
    const patch = migrateAppRailSettings(
      isPlainRecord(savedProfile.settings) ? savedProfile.settings : undefined
    )
    const keepPluginsHidden =
      !isPlainRecord(savedProfile.settings) || savedProfile.settings.showPluginsButton === undefined
    if (!patch && !keepPluginsHidden) {
      return state
    }
    this.runtime.load.requestSave()
    return {
      ...state,
      settings: {
        ...state.settings,
        ...patch,
        ...(keepPluginsHidden ? { showPluginsButton: false } : {})
      }
    }
  }

  /** The sidebar Mobile item starts hidden for new profiles; profiles saved before without a choice keep it shown. */
  keepMobileButtonForExistingProfiles(
    state: PersistedState,
    savedProfile: unknown
  ): PersistedState {
    if (!isPlainRecord(savedProfile) || cohorts.isTelemetryOnlyProfile(savedProfile)) {
      return state
    }
    const saved = isPlainRecord(savedProfile.settings) ? savedProfile.settings : undefined
    if (typeof saved?.showMobileButton === 'boolean') {
      return state
    }
    this.runtime.load.requestSave()
    return { ...state, settings: { ...state.settings, showMobileButton: true } }
  }

  /** Orca chats follow a deleted workspace on new profiles; saved ones keep the older combined switch's choice. */
  seedDeleteOrcaChatsWithWorkspace(state: PersistedState, savedProfile: unknown): PersistedState {
    const saved =
      isPlainRecord(savedProfile) && isPlainRecord(savedProfile.settings)
        ? savedProfile.settings
        : undefined
    const combined = saved?.deleteChatHistoryWithWorkspace === true
    if (typeof saved?.deleteOrcaChatsWithWorkspace === 'boolean') {
      const both =
        saved.deleteOrcaChatsWithWorkspace && saved.deleteAgentTranscriptsWithWorkspace === true
      // A combined switch that no longer says "both on" was changed by an older build since.
      if (combined === both) {
        return state
      }
      this.runtime.load.requestSave()
      return {
        ...state,
        settings: {
          ...state.settings,
          deleteOrcaChatsWithWorkspace: combined,
          deleteAgentTranscriptsWithWorkspace: combined
        }
      }
    }
    const fresh = !isPlainRecord(savedProfile) || cohorts.isTelemetryOnlyProfile(savedProfile)
    this.runtime.load.requestSave()
    return {
      ...state,
      settings: {
        ...state.settings,
        deleteOrcaChatsWithWorkspace: fresh || combined,
        deleteAgentTranscriptsWithWorkspace: combined,
        deleteChatHistoryWithWorkspace: combined
      }
    }
  }

  migrateTelemetry(
    state: PersistedState,
    fileExistedOnLoad: boolean,
    assignOnboardingAgentSurfaceCohort?: () => OnboardingAgentSurfaceCohort
  ): PersistedState {
    return this.seedMilestoneInstallCohort(
      this.migrateTelemetryIdentity(state, fileExistedOnLoad, assignOnboardingAgentSurfaceCohort),
      fileExistedOnLoad
    )
  }

  /** Freeze once so upgraded profiles' first post-release interaction is never counted as activation. */
  private seedMilestoneInstallCohort(
    state: PersistedState,
    fileExistedOnLoad: boolean
  ): PersistedState {
    const telemetry = state.settings?.telemetry
    if (!telemetry || telemetry.protectedMilestones?.installCohort !== undefined) {
      return state
    }
    this.runtime.load.requestSave()
    return {
      ...state,
      settings: {
        ...state.settings,
        telemetry: {
          ...telemetry,
          protectedMilestones: {
            ...telemetry.protectedMilestones,
            installCohort: fileExistedOnLoad ? 'existing' : 'fresh'
          }
        }
      }
    }
  }

  private migrateTelemetryIdentity(
    state: PersistedState,
    fileExistedOnLoad: boolean,
    assignOnboardingAgentSurfaceCohort?: () => OnboardingAgentSurfaceCohort
  ): PersistedState {
    const existing = state.settings?.telemetry
    const installId = existing?.installId
    const validId = isTelemetryInstallId(installId)
    const inherited = parseOnboardingAgentSurfaceCohort(existing?.onboardingAgentSurfaceCohort)
    // Partial telemetry blocks still require migration unless all invariants hold.
    if (
      typeof existing?.existedBeforeTelemetryRelease === 'boolean' &&
      validId &&
      existing.onboardingAgentSurfaceCohort === inherited &&
      (existing.optedIn === true || existing.optedIn === false || existing.optedIn === null)
    ) {
      return state
    }
    const resolvedExistedBefore =
      typeof existing?.existedBeforeTelemetryRelease === 'boolean'
        ? existing.existedBeforeTelemetryRelease
        : fileExistedOnLoad
    this.runtime.load.requestSave()
    return {
      ...state,
      settings: {
        ...state.settings,
        telemetry: {
          ...existing,
          existedBeforeTelemetryRelease: resolvedExistedBefore,
          optedIn: typeof existing?.optedIn === 'boolean' ? existing.optedIn : null,
          installId: validId ? installId : randomUUID(),
          onboardingAgentSurfaceCohort: validId
            ? inherited
            : fileExistedOnLoad
              ? undefined
              : assignOnboardingAgentSurfaceCohort?.()
        }
      }
    }
  }
}

// APIMes is a fork of Orca (https://github.com/stablyai/orca, MIT). Upstream copy keeps saying
// "Orca"; rewriting it here, at display time, keeps the locale catalogs identical to upstream so
// syncing them never conflicts. The `orca` CLI command, orca:// links and Orca's folder names are
// rewritten to APIMes's (apimes-machine-names.ts); other lowercase identifiers and domains stay.

import { displayName } from './apimes-display-name'
import { isApimesForkActive } from './apimes-fork-mode'

/** The name people see: UI copy, dialogs, menus, notifications, CLI output. */
export const APIMES_PRODUCT_NAME = displayName

/** The name in what this app writes for agents and into their config files: block markers, plugin
 *  and hook metadata, theme names, prompts. Earlier builds wrote "APIMes Studio" there and find
 *  their own entries by it (Codex even hashes the hook status line), so it must not change. */
export const APIMES_AGENT_PRODUCT_NAME = 'APIMes Studio'

/** The phone app's name on the home screen and in notifications (mobile/app.json expo.name). */
export const APIMES_MOBILE_APP_NAME = displayName

/** The phone app's own name: APIMes in the fork, Orca upstream. */
export function mobileAppName(): string {
  return isApimesForkActive() ? APIMES_MOBILE_APP_NAME : 'Orca'
}

// The all-caps wordmark (the landing page's 「ORCA」) is the name too; `APIMES_STUDIO_*` variables and
// `ORCA-20`-style ticket ids are not.
const UPSTREAM_BRAND = /\bOrca\b|\bORCA\b(?!-)/g

// German's possessive ("Orcas Server"); a name that ends in s takes only the apostrophe.
const UPSTREAM_BRAND_GENITIVE = /\bOrcas\b/g

/** Replaces the upstream product name in user-facing copy. */
// Folder names in copy (`~/.apimes-studio-remote`, `~/.orca`) follow apimes-machine-names.ts.
const UPSTREAM_HOME_DIRS: readonly [RegExp, string][] = [
  [/~\/\.apimes-studio-remote\b/g, '~/.apimes-studio-remote'],
  [/(~\/|%USERPROFILE%\\)\.orca(?![\w-])/g, '$1.apimes-studio'],
  [/\borca:\/\//g, 'apimes-studio://'],
  // The repo config file (`orca.yaml`) and repo folder (`.orca/`) follow apimes-machine-names.ts.
  [/\borca\.yaml\b/g, 'apimes-studio.yaml'],
  [/(^|[\s`'"(])\.orca\//g, '$1.apimes-studio/'],
  // Bundled skill names (config/scripts/skills/bundle-generation/apimes-skill-text.mjs).
  // No lookbehind: the phone pages load this and must run on iOS 15.1.
  [
    /(^|[^\w-])orca-(cli|computer-use|emulator-android|emulator|jira|linear|per-workspace-env|plugin-authoring)(?![\w-])/g,
    '$1apimes-studio-$2'
  ],
  // The CLI command (cliCommandName): `orca terminal list`, `orca-ide serve`, `orca --help`, a bare
  // `orca` in backticks, and the Windows `orca.cmd`/`orca.exe`. Paths (`/usr/bin/orca`), `orca-dev`,
  // and `orca-*` file names are left alone.
  // Chinese copy puts the command after full-width punctuation (：，、。（) and before Han words.
  [
    /(^|[\s`'"([{=|;&>\uff1a\uff0c\u3001\u3002\uff08])orca(?:-ide)?(?=[ \t]+(?:[a-z][\w-]*|--?[a-z]|<|[\u4e00-\u9fff]))/gm,
    '$1apimes'
  ],
  // The host daemon (docs/apimes/upstream-sync/apimes_rename.py daemon names): "(orcad)", `apimes-studiod.log`;
  // protocol ids like `orcad.migration.v1` and paths stay.
  [/(^|[^\w./\\-])orcad(?![\w-]|\.(?!log\b)\w)/g, '$1apimes-studiod'],
  [/`orca(?:-ide)?`/g, '`apimes`'],
  [/(^|[^\w./\\-])orca\.(cmd|exe)\b/g, '$1apimes.$2'],
  // Session addresses (orca-session-address-prefix.ts): `orca_session_id:<id>` shows as
  // `apimes_session_id:<id>`; columns like `creator_orca_session_id` stay.
  [/(^|[^\w-])orca_session_id:/g, '$1apimes_session_id:'],
  [/(^|[^\w-])APIMES_STUDIO_SESSION_ID:/g, '$1APIMES_SESSION_ID:'],
  // Share-link examples (skill-share-link.ts): APIMes hosts the share pages.
  [/\bhttps:\/\/app\.orca\.dev\/(skills|bots)\/share\//g, 'https://share.apimes.com/$1/share/'],
  // The page that links the installers (APIMES_STUDIO_DOWNLOAD_PAGE_URL).
  [/\borca\.dev\/download\b/g, 'www.apimes.com/#download']
]
// The stats share card's footer link names the product's site, not Orca's repo. Only that repo's bare
// address: other repos (`orca-plugins`), clone URLs (`orca.git`) and pages (`orca/issues`) stay.
const UPSTREAM_SITE = /\bgithub\.com\/stablyai\/orca(?![\w/-]|[.?#]\w)/g

// The cloud account is the APIMes account (apimes-cloud.ts): "Orca account", "Orca Cloud", "Sign in to
// Orca" and their Chinese forms name APIMes, not the app. Applied before the product name.
const UPSTREAM_ACCOUNT_NAMES: readonly [RegExp, string][] = [
  [/\bOrca Cloud\b/g, 'APIMes'],
  [/\bOrca (account|Account)\b/g, 'APIMes $1'],
  [/\b(Sign in|sign in|Signed in|signed in|Reconnect|reconnect) to Orca\b/g, '$1 to APIMes'],
  [/Orca ?(\u8d26\u6237|\u5e10\u6237|\u8d26\u53f7)/g, 'APIMes \u8d26\u6237'],
  [/\u767b\u5f55 ?Orca(?=$|[\s\uff0c\u3002,.\uff01!\u3001])/g, '\u767b\u5f55 APIMes']
]

function rebrandCopy(text: string, productName: string): string {
  if (!/orca/i.test(text)) {
    return text
  }
  return machineNames(
    UPSTREAM_ACCOUNT_NAMES.reduce((copy, [pattern, name]) => copy.replace(pattern, name), text)
      .replace(/\bOrca Mobile\b/g, APIMES_MOBILE_APP_NAME)
      .replace(UPSTREAM_BRAND, productName)
      .replace(UPSTREAM_SITE, 'www.apimes.com')
  )
}

function machineNames(text: string): string {
  return UPSTREAM_HOME_DIRS.reduce((copy, [pattern, name]) => copy.replace(pattern, name), text)
}

// Noncharacters never occur in real text, so they can mark spans inside a string.
const VERBATIM_OPEN = '\uFDD0'
const VERBATIM_CLOSE = '\uFDD1'
const VERBATIM_MARKS = /[\uFDD0\uFDD1\uFDD2]/g
// A cut-off span (a line or length limit) still keeps its text: an open mark runs to the end, a
// lone close mark from the start.
const VERBATIM_SPAN = /\uFDD0([^\uFDD0\uFDD1]*)(?:\uFDD1|$)|^([^\uFDD0\uFDD1]*)\uFDD1/g
// Why a word-like stand-in: rules that look at the next word (`orca <command>`) still see one.
const VERBATIM_STAND_IN = /v(\d+)\uFDD2/g

/** Marks text written by people, bots or catalogs so the brand rewrite leaves it as written. Only
 *  for strings that then pass through a brand rewrite (t() values, CLI output), which drops the marks. */
export function verbatim(text: string): string {
  return isApimesForkActive()
    ? `${VERBATIM_OPEN}${text.replace(VERBATIM_MARKS, '')}${VERBATIM_CLOSE}`
    : text
}

/** Rewrites copy outside verbatim() spans with `rewrite`; the spans come back unchanged, unmarked. */
export function rewriteOutsideVerbatim(text: string, rewrite: (copy: string) => string): string {
  if (!text.includes(VERBATIM_OPEN) && !text.includes(VERBATIM_CLOSE)) {
    return rewrite(text)
  }
  const kept: string[] = []
  const masked = text
    .replace(
      VERBATIM_SPAN,
      (_span, inner: string | undefined, head: string | undefined) =>
        `v${kept.push(inner ?? head ?? '') - 1}\uFDD2`
    )
    .replace(/[\uFDD0\uFDD1]/g, '')
  return rewrite(masked)
    .replace(VERBATIM_STAND_IN, (_standIn, index: string) => kept[Number(index)] ?? '')
    .replace(VERBATIM_MARKS, '')
}

function rebrand(text: string, productName: string): string {
  if (!isApimesForkActive()) {
    return text
  }
  return rewriteOutsideVerbatim(text, (copy) => rebrandCopy(copy, productName))
}

/** Only the CLI command, folders, links and session addresses, never the product name: for machine
 *  output (CLI JSON), whose words people and bots wrote. */
export function applyApimesMachineNames(text: string): string {
  if (!isApimesForkActive()) {
    return text
  }
  return rewriteOutsideVerbatim(text, (copy) => (/orca/i.test(copy) ? machineNames(copy) : copy))
}

export function applyApimesBrand(text: string): string {
  return rebrand(text, APIMES_PRODUCT_NAME)
}

/** applyApimesBrand for agent-facing and machine-matched text; see APIMES_AGENT_PRODUCT_NAME. */
export function applyApimesAgentBrand(text: string): string {
  return rebrand(text, APIMES_AGENT_PRODUCT_NAME)
}

/** Text this app writes for an agent, in the app's name; the values filled in stay as written. */
export function agentText(
  literals: TemplateStringsArray,
  ...values: readonly (string | number)[]
): string {
  return applyApimesAgentBrand(
    literals.reduce((text, literal, index) => text + verbatim(String(values[index - 1])) + literal)
  )
}

/** Fixed text as earlier builds saved it and as this app writes it: whatever reads it back takes both. */
export function eitherAppName(text: string): readonly string[] {
  return [...new Set([text, rebrandCopy(text, APIMES_AGENT_PRODUCT_NAME)])]
}

/** Where `text` ends when `value` has it at `at` in either name; -1 otherwise. */
export function eitherAppNameEnd(value: string, text: string, at = 0): number {
  const found = eitherAppName(text).find((name) => value.startsWith(name, at))
  return found === undefined ? -1 : at + found.length
}

// These static translations mention the executable next to punctuation or non-Latin text.
const CLI_TRANSLATIONS = new Set([
  'settings.uninstall.searchDescription',
  'auto.components.settings.SshTargetForm.allowRemoteCliControlHelp',
  'auto.components.feature.tips.FeatureTipsModal.ce13a742d0',
  'auto.components.emulator.pane.MobileEmulatorAgentSetupGuideSteps.64fb057667',
  'auto.components.settings.mobile.emulator.search.9353854ff3',
  'auto.components.settings.mobile.emulator.search.d4b7833894',
  'auto.components.settings.shortcuts.search.afda131738',
  'auto.components.settings.appearance.search.1f2880a9d5'
])

/** i18next post-processor: every translated string (t(), <Trans>, fallbacks) passes through it. */
export const APIMES_BRAND_POST_PROCESSOR = {
  type: 'postProcessor' as const,
  name: 'apimes-brand',
  process: (value: unknown, key?: string | string[]): unknown => {
    if (typeof value !== 'string' || !isApimesForkActive()) {
      return value
    }
    const lookup = Array.isArray(key) ? key[0] : key
    return rewriteOutsideVerbatim(value, (copy) => {
      const output = rebrandCopy(
        copy.replace(UPSTREAM_BRAND_GENITIVE, `${APIMES_PRODUCT_NAME}’`),
        APIMES_PRODUCT_NAME
      )
      return lookup && CLI_TRANSLATIONS.has(lookup)
        ? output.replace(/(^|[^\w./-])orca(?![\w/-]|\.\w)/g, '$1apimes')
        : output
    })
  }
}

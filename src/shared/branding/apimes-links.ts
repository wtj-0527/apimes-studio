// APIMes fork layer (see docs/apimes/FORK.md). Upstream UI links to Orca's own sites: docs, changelog,
// GitHub, Discord, X, the plugin site, the mobile download page and the support mailbox. APIMes has no counterparts yet,
// so those destinations are not opened; entry points that only lead there are hidden.
import { isApimesForkActive } from './apimes-fork-mode'

const UPSTREAM_HOSTS = ['orca.dev', 'onorca.dev', 'stably.ai']
const UPSTREAM_PATHS: readonly { host: string; path: RegExp }[] = [
  { host: 'github.com', path: /^\/stablyai\/orca(?:[/?#]|$)/i },
  { host: 'discord.gg', path: /^\/fzjDKHxv8Q(?:[/?#]|$)/ },
  { host: 'x.com', path: /^\/orca_build(?:[/?#]|$)/i },
  { host: 'twitter.com', path: /^\/orca_build(?:[/?#]|$)/i }
]

/** True for pages on Orca's own sites (orca.dev, onorca.dev, its GitHub and community). */
export function isUpstreamProjectUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  // Orca's support address (help@stably.ai) and any other stably.ai mailbox.
  if (parsed.protocol === 'mailto:') {
    return /@stably\.ai$/i.test(decodeURIComponent(parsed.pathname))
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  if (UPSTREAM_HOSTS.some((root) => host === root || host.endsWith(`.${root}`))) {
    return true
  }
  return UPSTREAM_PATHS.some((entry) => entry.host === host && entry.path.test(parsed.pathname))
}

/** Whether APIMes opens this link; upstream mode (upstream's own tests) opens everything. */
export function apimesOpensExternalUrl(url: string): boolean {
  return !isApimesForkActive() || !isUpstreamProjectUrl(url)
}

/** Upstream community links (docs, changelog, GitHub, Discord, X) are shown only upstream. */
export function apimesShowsUpstreamCommunity(): boolean {
  return !isApimesForkActive()
}

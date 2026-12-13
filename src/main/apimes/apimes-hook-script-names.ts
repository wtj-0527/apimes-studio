// APIMes fork layer (docs/apimes/FORK.md): managed hook and status-line scripts carry APIMes Studio's
// name in their shell/PowerShell variables and functions, not Orca's.
import { isApimesForkActive } from '../../shared/branding/apimes-fork-mode'

/** A managed script about to be written: `orca_hook_cache_path`, `$orca_curl_tok` and the like
 *  become `apimes_studio_…`, and the temp files only the script itself reads
 *  (`.orca-hook-curl.*`, `orca-claude-statusline-last-*`) drop Orca too. Binary content is
 *  written as is. */
export function orcaScriptVariables(content: string | Buffer): string | Buffer {
  return isApimesForkActive() && typeof content === 'string'
    ? content
        .replace(/\borca_(?=[a-z])/g, 'apimes_studio_')
        .replace(/\borca-(?=hook-curl\.|claude-statusline-last-)/g, 'apimes-studio-')
    : content
}

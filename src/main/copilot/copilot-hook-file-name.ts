// Mes fork layer (docs/mes/FORK.md): APIMes Studio keeps its Copilot hooks in
// `hooks/apimes-studio.json`; an installed Orca's `hooks/orca.json` is never touched.
import { orcaFileName } from '../../shared/branding/mes-machine-names'

/** `hooks/<name>` in the Copilot home: APIMes Studio's own file name. */
export function copilotHookFileName(): string {
  return orcaFileName('orca.json')
}

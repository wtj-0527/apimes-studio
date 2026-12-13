import type { CodexAppServerConnection } from './codex-app-server-connection-types'
import { applyApimesBrand } from '../../../shared/branding/apimes-brand'

/** How Codex sees this app; the title is the product name (APIMes in the fork). */
export function codexAppServerClientInfo(): { name: string; title: string; version: string } {
  return { name: 'orca_desktop', title: applyApimesBrand('Orca'), version: '0.0.0' }
}

/** The caller owns the bound; null leaves cancellation to its startup signal. */
export async function initializeCodexAppServerConnection(
  connection: CodexAppServerConnection,
  timeoutMs: number | null
): Promise<void> {
  await connection.request(
    'initialize',
    {
      clientInfo: codexAppServerClientInfo(),
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
        mcpServerOpenaiFormElicitation: false,
        // Lets a user thread in Full Access show an MCP server's form instead of Codex declining it.
        extensions: { 'openai/standard-form-input': {} }
      }
    },
    { timeoutMs }
  )
  connection.notify('initialized')
}

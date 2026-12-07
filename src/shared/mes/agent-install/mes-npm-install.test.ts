import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../branding/mes-fork-mode'
import { agentSessionInstallCommand } from '../../agent-session/lifecycle/launch/agent-session-setup-commands'
import { NVM_INSTALL_URL, withNodeForNpmInstall } from './mes-npm-install'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

describe('withNodeForNpmInstall', () => {
  it('installs Node.js through nvm before an npm global install when npm is missing', () => {
    const line = withNodeForNpmInstall('npm install -g @deepseek-ai/dsh')
    expect(line.startsWith("bash -c 'command -v npm >/dev/null 2>&1 || ")).toBe(true)
    expect(line).toContain(NVM_INSTALL_URL)
    expect(line).toContain('nvm install --lts')
    expect(line.endsWith("&& npm install -g @deepseek-ai/dsh'")).toBe(true)
  })

  it('leaves other installers and upstream mode alone', () => {
    const curl = 'curl -fsSL https://mimo.xiaomi.com/install | bash'
    expect(withNodeForNpmInstall(curl)).toBe(curl)
    setMesUpstreamTestMode(true)
    expect(withNodeForNpmInstall('npm install -g cline')).toBe('npm install -g cline')
    setMesUpstreamTestMode(false)
  })

  it('reaches the chat install line for npm agents, not on Windows', () => {
    expect(agentSessionInstallCommand('dsh', 'linux')).toContain('nvm install --lts')
    expect(agentSessionInstallCommand('mimo-code', 'linux')).toBe(
      'curl -fsSL https://mimo.xiaomi.com/install | bash'
    )
  })
})

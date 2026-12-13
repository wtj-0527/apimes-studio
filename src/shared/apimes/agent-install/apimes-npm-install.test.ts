import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../branding/apimes-fork-mode'
import { agentSessionInstallCommand } from '../../agent-session/lifecycle/launch/agent-session-setup-commands'
import {
  NODE_DIST_MIRROR,
  NVM_INSTALL_URL,
  NVM_SOURCE_MIRROR,
  withBzip2ForInstall,
  withNodeForNpmInstall
} from './apimes-npm-install'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('withNodeForNpmInstall', () => {
  it('installs Node.js through nvm before an npm global install when npm is missing', () => {
    const line = withNodeForNpmInstall('npm install -g @deepseek-ai/dsh')
    expect(line.startsWith("bash -c 'command -v npm >/dev/null 2>&1 || ")).toBe(true)
    expect(line).toContain(NVM_INSTALL_URL)
    expect(line).toContain('nvm install --lts')
    expect(line.endsWith("&& npm install -g @deepseek-ai/dsh'")).toBe(true)
  })

  it('gets nvm and Node.js from domestic mirrors unless the user chose others', () => {
    const line = withNodeForNpmInstall('npm install -g cline')
    expect(NVM_INSTALL_URL.startsWith('https://gitee.com/mirrors/nvm/')).toBe(true)
    expect(line).toContain(`NVM_SOURCE="\${NVM_SOURCE:-${NVM_SOURCE_MIRROR}}"`)
    expect(line).toContain(`NVM_NODEJS_ORG_MIRROR="\${NVM_NODEJS_ORG_MIRROR:-${NODE_DIST_MIRROR}}"`)
  })

  it('sources nvm from where its installer puts it, $XDG_CONFIG_HOME/nvm when that is set', () => {
    const line = withNodeForNpmInstall('npm install -g cline')
    // nvm_default_install_dir in nvm's install.sh; a hardcoded ~/.nvm failed under XDG_CONFIG_HOME.
    expect(line).toContain('${XDG_CONFIG_HOME:+$XDG_CONFIG_HOME/nvm}')
    expect(line).toContain('. "$NVM_DIR/nvm.sh"')
    expect(line).not.toContain('$HOME/.nvm/nvm.sh')
  })

  it.skipIf(process.platform === 'win32')(
    'reinstalls a Node.js an interrupted install left without npm, then installs the agent',
    () => {
      // A fake nvm: the first install leaves the version without npm ("already installed" on
      // every later run); after uninstall, install links npm, as a complete extraction does.
      const home = mkdtempSync(join(tmpdir(), 'apimes-npm-repair-'))
      try {
        const nvmDir = join(home, '.nvm')
        const bin = join(home, 'node-bin')
        mkdirSync(nvmDir)
        mkdirSync(bin)
        writeFileSync(
          join(nvmDir, 'nvm.sh'),
          [
            `export PATH="${bin}:$PATH"`,
            'nvm() { echo "nvm $*" >> "$HOME/calls"',
            '  if [ "$1" = install ] && [ -f "$HOME/uninstalled" ]; then',
            `    printf '#!/bin/sh\\necho "npm $*" >> "$HOME/calls"\\n' > "${bin}/npm"; chmod +x "${bin}/npm"`,
            '  fi',
            '  if [ "$1" = uninstall ]; then touch "$HOME/uninstalled"; fi; }'
          ].join('\n')
        )
        chmodSync(join(nvmDir, 'nvm.sh'), 0o755)
        const line = withNodeForNpmInstall('npm install -g cline')
        execFileSync('/bin/sh', ['-c', line], {
          env: { HOME: home, PATH: '/usr/bin:/bin' },
          stdio: 'pipe'
        })
        const calls = execFileSync('cat', [join(home, 'calls')], { encoding: 'utf8' })
        expect(calls.trim().split('\n')).toEqual([
          'nvm install --lts',
          'nvm deactivate',
          'nvm uninstall --lts',
          'nvm install --lts',
          'npm install -g cline'
        ])
      } finally {
        rmSync(home, { recursive: true, force: true })
      }
    }
  )

  it('leaves other installers and upstream mode alone', () => {
    const curl = 'curl -fsSL https://mimo.xiaomi.com/install | bash'
    expect(withNodeForNpmInstall(curl)).toBe(curl)
    setApimesUpstreamTestMode(true)
    expect(withNodeForNpmInstall('npm install -g cline')).toBe('npm install -g cline')
    setApimesUpstreamTestMode(false)
  })

  it('reaches the chat install line for npm agents, not on Windows', () => {
    expect(agentSessionInstallCommand('dsh', 'linux')).toContain('nvm install --lts')
    expect(agentSessionInstallCommand('mimo-code', 'linux')).toBe(
      'curl -fsSL https://mimo.xiaomi.com/install | bash'
    )
  })
})

describe('withBzip2ForInstall', () => {
  const goose =
    'curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | bash'

  it('gets bzip2 before the Goose installer on Linux, then runs the installer either way', () => {
    const line = withBzip2ForInstall(goose, 'linux')
    expect(line.startsWith("bash -c 'command -v bzip2 >/dev/null 2>&1 || ")).toBe(true)
    expect(line).toContain('sudo apt-get install -y bzip2')
    expect(line.endsWith(`; ${goose}'`)).toBe(true)
    expect(agentSessionInstallCommand('goose', 'linux')).toBe(line)
  })

  it('leaves macOS, other installers and upstream mode alone', () => {
    expect(withBzip2ForInstall(goose, 'darwin')).toBe(goose)
    const kilo = 'curl -fsSL https://kilo.ai/cli/install | bash'
    expect(withBzip2ForInstall(kilo, 'linux')).toBe(kilo)
    setApimesUpstreamTestMode(true)
    expect(withBzip2ForInstall(goose, 'linux')).toBe(goose)
    setApimesUpstreamTestMode(false)
  })
})

import { expect, it } from 'vitest'
import { buildAgentFeatureSkillInstallCommand } from '../../../../../shared/skills/installation/agent-feature-install-commands'
import { buildSkillCommandForRuntime } from './skill-runtime-command'

it('keeps copied installs and WSL updates pinned to the build repository and full commit', () => {
  const sourceCommit = '1234567890abcdef1234567890abcdef12345678'
  const url =
    'https://github.com/wtj-0527/apimes-studio/tree/1234567890abcdef1234567890abcdef12345678'
  const command = buildAgentFeatureSkillInstallCommand(['apimes-studio-linear'], { sourceCommit })
  expect(command).toBe(`npx skills@1.7.2 add ${url} --skill apimes-studio-linear --global`)
  expect(buildSkillCommandForRuntime(command, { runtime: 'wsl', label: 'WSL' }, 'win32')).toBe(
    `env LC_ALL=C ${command}`
  )
  expect(
    buildAgentFeatureSkillInstallCommand(['apimes-studio-cli', 'orchestration'], {
      sourceCommit,
      global: false
    })
  ).toBe(`npx skills@1.7.2 add ${url} --skill apimes-studio-cli --skill orchestration`)
  for (const bad of [
    '',
    'main',
    '0'.repeat(40),
    '1234567',
    `${sourceCommit}0`,
    `${sourceCommit};echo`,
    'z'.repeat(40)
  ]) {
    expect(() =>
      buildAgentFeatureSkillInstallCommand(['orchestration'], { sourceCommit: bad })
    ).toThrow()
  }
})

import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { BASH_CWD_REPORT_BLOCK, ZSH_CWD_REPORT_BLOCK } from './shell-cwd-report'

for (const [shell, block, report] of [
  ['bash', BASH_CWD_REPORT_BLOCK, '__orca_osc133_cwd_report'],
  ['zsh', ZSH_CWD_REPORT_BLOCK, '__orca_cwd_report']
] as const) {
  it.skipIf(process.platform === 'win32' || spawnSync(shell, ['--version']).status !== 0)(
    `${shell} escapes path bytes and cannot inject a second OSC report`,
    () => {
      const script = [
        block,
        "PWD=$'/a b/%é\\007\\033]7;other'",
        report,
        report,
        'PWD=/safe',
        report
      ].join('\n')
      const result = spawnSync(shell, ['-f', '-c', script], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH }
      })
      expect(result.status).toBe(0)
      const encoded = '\x1b]7;file://localhost/a%20b/%25%C3%A9%07%1B%5D7%3Bother\x07'
      expect(result.stdout).toBe(`${encoded}${encoded}\x1b]7;file://localhost/safe\x07`)
    }
  )
}

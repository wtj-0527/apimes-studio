import { expect, it } from 'vitest'
import { buildAgentStartupPlan } from './tui-agent-startup'
import { buildSleepingAgentLaunchConfig } from '../../agent-session/lifecycle/resume/sleeping-agent-launch-config'
import { tokenizeStartupCommand } from './tui-agent-startup-shell'
import { buildAgentResumeStartupPlan } from './tui-agent-resume-startup'

// Enter on Codex's update screen runs a global install and exits; a woken agent's first message is that Enter.
it('resumes Codex with its startup update screen off, from a recorded command too', () => {
  for (const agentCommand of [undefined, 'codex --dangerously-bypass-approvals-and-sandbox']) {
    const resumed = buildAgentResumeStartupPlan({
      agent: 'codex',
      providerSession: { key: 'session_id', id: 'thread-1' },
      cmdOverrides: {},
      platform: 'linux',
      shell: 'posix',
      agentCommand
    })
    expect(resumed!.launchCommand).toMatch(
      /check_for_update_on_startup=false'? '?resume'? '?thread-1'?$/
    )
  }
})

it("puts a Claude resume's own folder on the claude invocation, after a cd to its recorded folder", () => {
  const resumed = buildAgentResumeStartupPlan({
    agent: 'claude',
    providerSession: { key: 'session_id', id: 's-1', cwd: '/work/app' },
    cmdOverrides: {},
    platform: 'linux',
    shell: 'posix',
    launchCwd: '/work',
    claudeResumeFolder: { kind: 'config-dir', configDir: '/home/me/.claude-a' },
    typedLineShell: 'zsh'
  })
  expect(resumed!.launchCommand).toBe(
    "cd '/work/app' && CLAUDE_CONFIG_DIR='/home/me/.claude-a' claude '--resume' 's-1'"
  )
  expect(resumed!.env).toEqual({ DISABLE_AUTOUPDATER: '1' })
})

it.each([
  ['darwin', 'posix'],
  ['win32', 'powershell'],
  ['win32', 'cmd']
] as const)(
  'replays the persisted Claude launch model after the picker changes (%s, %s)',
  (platform, shell) => {
    const launched = buildAgentStartupPlan({
      agent: 'claude',
      prompt: '',
      allowEmptyPromptLaunch: true,
      cmdOverrides: {},
      platform,
      shell,
      sessionOptions: { model: 'launch-model' },
      sessionOptionsOverrideAgentArgs: true
    })
    const recorded = buildSleepingAgentLaunchConfig(
      JSON.parse(JSON.stringify(launched!.launchConfig))
    )
    const resumed = buildAgentResumeStartupPlan({
      agent: 'claude',
      providerSession: { key: 'session_id', id: 'saved-session' },
      cmdOverrides: {},
      platform,
      shell,
      ...recorded,
      sessionOptions: { model: 'later-picker-model' },
      sessionOptionsOverrideAgentArgs: true
    })
    const parsed = tokenizeStartupCommand(resumed!.launchCommand, shell)
    expect(parsed.ok && parsed.tokens).toEqual([
      'claude',
      '--model',
      'launch-model',
      '--resume',
      'saved-session'
    ])
  }
)

it.each([
  ['darwin', 'posix'],
  ['win32', 'powershell'],
  ['win32', 'cmd']
] as const)(
  'applies inherited Codex model and effort over a recorded command on follow-up resume (%s, %s)',
  (platform, shell) => {
    const launched = buildAgentStartupPlan({
      agent: 'codex',
      prompt: '',
      allowEmptyPromptLaunch: true,
      cmdOverrides: {},
      platform,
      shell,
      agentArgs: '--search',
      sessionOptions: { model: 'gpt-5.2-codex', effort: 'high' },
      sessionOptionsOverrideAgentArgs: true
    })
    const recorded = buildSleepingAgentLaunchConfig(
      JSON.parse(JSON.stringify(launched!.launchConfig))
    )
    const resumed = buildAgentResumeStartupPlan({
      agent: 'codex',
      providerSession: { key: 'session_id', id: 'saved-thread' },
      cmdOverrides: {},
      platform,
      shell,
      ...recorded,
      sessionOptions: { model: 'gpt-5.2-codex', effort: 'high' },
      sessionOptionsOverrideAgentArgs: true,
      sessionOptionsOverrideRecordedCommand: true
    })
    const parsed = tokenizeStartupCommand(resumed!.launchCommand, shell)
    expect(parsed.ok && parsed.tokens).toEqual([
      'codex',
      ...(platform === 'darwin' ? ['-c', 'disable_paste_burst=true'] : []),
      '--search',
      '-m',
      'gpt-5.2-codex',
      '-c',
      'model_reasoning_effort=high',
      '-c',
      'check_for_update_on_startup=false',
      'resume',
      'saved-thread'
    ])
  }
)

it('applies inherited Claude model and effort over a recorded command without duplicating --model or --effort', () => {
  const launched = buildAgentStartupPlan({
    agent: 'claude',
    prompt: '',
    allowEmptyPromptLaunch: true,
    cmdOverrides: {},
    platform: 'linux',
    shell: 'posix',
    agentArgs: '--dangerously-skip-permissions',
    sessionOptions: { model: 'opus', effort: 'high' },
    sessionOptionsOverrideAgentArgs: true
  })
  const recorded = buildSleepingAgentLaunchConfig(
    JSON.parse(JSON.stringify(launched!.launchConfig))
  )
  const resumed = buildAgentResumeStartupPlan({
    agent: 'claude',
    providerSession: { key: 'session_id', id: 'saved-session', effort: 'medium' },
    cmdOverrides: {},
    platform: 'linux',
    shell: 'posix',
    ...recorded,
    sessionOptions: { model: 'opus', effort: 'high' },
    sessionOptionsOverrideAgentArgs: true,
    sessionOptionsOverrideRecordedCommand: true
  })
  const parsed = tokenizeStartupCommand(resumed!.launchCommand, 'posix')
  expect(parsed.ok && parsed.tokens).toEqual([
    'claude',
    '--dangerously-skip-permissions',
    '--model',
    'opus',
    '--effort',
    'high',
    '--resume',
    'saved-session'
  ])
})

it.each([
  ['darwin', 'posix'],
  ['linux', 'posix'],
  ['win32', 'powershell'],
  ['win32', 'cmd']
] as const)(
  'resumes an APIMes Codex session recorded before the image tool header with it (%s, %s)',
  (platform, shell) => {
    const oldArgs = '-c model_provider=apimes -c model_providers.apimes.wire_api=responses'
    const header =
      'model_providers.apimes.http_headers.x-openai-actor-authorization=local-image-extension'
    const launched = buildAgentStartupPlan({
      agent: 'codex',
      prompt: '',
      allowEmptyPromptLaunch: true,
      cmdOverrides: {},
      platform,
      shell,
      agentArgs: oldArgs
    })
    const resume = (recorded: { agentArgs?: string; agentCommand?: string }) =>
      buildAgentResumeStartupPlan({
        agent: 'codex',
        providerSession: { key: 'session_id', id: 'thread-1' },
        cmdOverrides: {},
        platform,
        shell,
        ...recorded
      })!
    const first = resume(launched!.launchConfig)
    // The upgraded recipe is recorded, and resuming it again adds nothing.
    for (const plan of [first, resume(first.launchConfig), resume({ agentArgs: oldArgs })]) {
      const parsed = tokenizeStartupCommand(plan.launchCommand, shell)
      const tokens = parsed.ok ? parsed.tokens : []
      expect(tokens.filter((token) => token === header)).toHaveLength(1)
      expect(tokens[tokens.indexOf(header) - 1]).toBe('-c')
    }
  }
)

it("records a Claude fork's parent and replays it when the fork's own id resumes (#72389)", () => {
  const forked = buildAgentResumeStartupPlan({
    agent: 'claude',
    providerSession: { key: 'session_id', id: 'parent-1' },
    cmdOverrides: {},
    platform: 'linux',
    shell: 'posix',
    fork: true
  })
  const recorded = buildSleepingAgentLaunchConfig(JSON.parse(JSON.stringify(forked!.launchConfig)))
  const resumed = buildAgentResumeStartupPlan({
    agent: 'claude',
    providerSession: { key: 'session_id', id: 'fork-1' },
    cmdOverrides: {},
    platform: 'linux',
    shell: 'posix',
    ...recorded
  })
  expect(resumed!.launchConfig.forkParentSessionId).toBe('parent-1')
})

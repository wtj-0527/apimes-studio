// apimes-rename: keep plugin CLI protocol
const handles = new Set([
  'terminal',
  'address',
  'terminalHandle',
  'agentTerminalHandle',
  'terminal_handle',
  'from_handle',
  'to_handle',
  'from',
  'to',
  'handle',
  'workerHandle',
  'coordinatorHandle'
])
const paths = new Set(['path', 'cwd', 'worktreePath', 'workspacePath'])
const selectors = new Set([
  '--id',
  '--terminal',
  '--from',
  '--to',
  '--worker',
  '--coordinator',
  '--worktree',
  '--workspace',
  '--cwd',
  '--path',
  '--session'
])

export function pluginArguments(argv: string[]): string[] {
  const end = argv.indexOf('--')
  return argv.map((value, index) => {
    if (end !== -1 && index >= end) {
      return value
    }
    const split = value.indexOf('=')
    const inline = value.startsWith('--') && split > 0
    const agentRead = index === 2 && argv[0] === 'agent' && argv[1] === 'read'
    if (!agentRead && !selectors.has(inline ? value.slice(0, split) : argv[index - 1])) {
      return value
    }
    const prefix = inline ? value.slice(0, split + 1) : ''
    return (
      prefix +
      value
        .slice(prefix.length)
        .replace(/^orca_session_id:/, 'apimes_session_id:')
        .replace(/^orca:/, 'apimes:')
        .replace(/([/\\])\.orca(?=[/\\]bots[/\\])/, '$1.apimes-studio')
    )
  })
}

export function pluginJson(text: string): string {
  if (
    !text.includes('apimes_session_id:') &&
    !text.includes('apimes:') &&
    !text.includes('.apimes-studio')
  ) {
    return text
  }
  try {
    const data: unknown = JSON.parse(text, (key, value: unknown) => {
      if (typeof value !== 'string') {
        return value
      }
      if (handles.has(key)) {
        return value.replace(/^apimes_session_id:/, 'orca_session_id:').replace(/^apimes:/, 'orca:')
      }
      if (paths.has(key)) {
        return value.replace(/([/\\])\.apimes-studio(?=[/\\]bots[/\\])/, '$1.orca')
      }
      return value
    })
    return JSON.stringify(data) + (text.endsWith('\n') ? '\n' : '')
  } catch {
    return text
  }
}

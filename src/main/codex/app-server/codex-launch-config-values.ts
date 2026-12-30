/** The `key=value` text of every `-c`/`--config` in a Codex command line. */
export function codexLaunchConfigValues(args: readonly string[]): string[] {
  return args.flatMap((arg, index) => {
    if (arg === '-c' || arg === '--config') {
      return [args[index + 1] ?? '']
    }
    const inline = /^(?:--config=|-c=?)(.+)$/.exec(arg)
    return inline ? [inline[1]!] : []
  })
}

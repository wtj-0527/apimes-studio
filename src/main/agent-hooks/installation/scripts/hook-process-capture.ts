/** Capture before Orca inserts its managed-script shell. */
export const HOOK_PARENT_CAPTURE =
  'APIMES_STUDIO_HOOK_AGENT_PID="${PPID:-}"; export APIMES_STUDIO_HOOK_AGENT_PID; '

const DARWIN_PS_STEP_UP = [
  '    apimes_studio_agent_cmdline=$(exec /bin/ps -p "$apimes_studio_agent_pid" -o ppid=,args= 2>/dev/null)',
  '    apimes_studio_agent_cmdline=${apimes_studio_agent_cmdline#"${apimes_studio_agent_cmdline%%[! ]*}"}',
  '    apimes_studio_agent_ppid=${apimes_studio_agent_cmdline%% *}',
  '    apimes_studio_agent_cmdline=${apimes_studio_agent_cmdline#* }',
  '    apimes_studio_agent_cmdline=${apimes_studio_agent_cmdline#"${apimes_studio_agent_cmdline%%[! ]*}"}',
  // Match the shell on argv[0] only: an agent's prompt in its args can quote this wrapper.
  '    case "${apimes_studio_agent_cmdline%% *}" in sh|*/sh|dash|*/dash|bash|*/bash|zsh|*/zsh)',
  '      case "$apimes_studio_agent_cmdline" in *APIMES_STUDIO_HOOK_AGENT_PID=*)',
  '        case "$apimes_studio_agent_ppid" in ""|0|1|*[!0-9]*) ;; *) apimes_studio_agent_pid=$apimes_studio_agent_ppid ;; esac ;; esac ;; esac'
]

const DARWIN_PS_LSTART = [
  // Match the host probe's timezone when comparing local-time lstart strings.
  '    apimes_studio_agent_start=$(TZ=UTC0 LC_ALL=C exec /bin/ps -p "$apimes_studio_agent_pid" -o lstart= 2>/dev/null)',
  '    apimes_studio_agent_start=${apimes_studio_agent_start#"${apimes_studio_agent_start%%[! ]*}"}',
  '    apimes_studio_agent_start=${apimes_studio_agent_start%"${apimes_studio_agent_start##*[! ]}"}',
  '    [ -z "$apimes_studio_agent_start" ] || apimes_studio_agent_process="{\\"pid\\":$apimes_studio_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\"$apimes_studio_agent_start\\"}"'
]

function buildDarwinPsCapture(agentExecutableGlob?: string): string[] {
  if (!agentExecutableGlob) {
    return [...DARWIN_PS_STEP_UP, ...DARWIN_PS_LSTART]
  }
  return [
    ...DARWIN_PS_STEP_UP,
    // CLAUDE_CODE_SHELL_PREFIX wrappers can sit between $PPID and the agent and hide their args from the shell step-up.
    // The step-up already read argv[0], so an unwrapped agent needs no extra ps.
    `    case "\${apimes_studio_agent_cmdline%% *}" in ${agentExecutableGlob}) ;; *)`,
    '      apimes_studio_agent_walk_pid=$apimes_studio_agent_pid apimes_studio_agent_walk_steps=0 apimes_studio_agent_matched_pid=',
    '      while [ "$apimes_studio_agent_walk_steps" -lt 8 ]; do',
    '        case "$apimes_studio_agent_walk_pid" in ""|0|1|*[!0-9]*) break ;; esac',
    '        apimes_studio_agent_walk_row=$(exec /bin/ps -p "$apimes_studio_agent_walk_pid" -o ppid=,comm= 2>/dev/null)',
    '        apimes_studio_agent_walk_row=${apimes_studio_agent_walk_row#"${apimes_studio_agent_walk_row%%[! ]*}"}',
    '        case "$apimes_studio_agent_walk_row" in *" "*) ;; *) break ;; esac',
    '        apimes_studio_agent_walk_ppid=${apimes_studio_agent_walk_row%% *}',
    '        apimes_studio_agent_walk_comm=${apimes_studio_agent_walk_row#* }',
    '        apimes_studio_agent_walk_comm=${apimes_studio_agent_walk_comm#"${apimes_studio_agent_walk_comm%%[! ]*}"}',
    `        case "$apimes_studio_agent_walk_comm" in ${agentExecutableGlob}) apimes_studio_agent_matched_pid=$apimes_studio_agent_walk_pid; break ;; esac`,
    '        apimes_studio_agent_walk_pid=$apimes_studio_agent_walk_ppid',
    '        apimes_studio_agent_walk_steps=$((apimes_studio_agent_walk_steps + 1))',
    '      done',
    '      [ -z "$apimes_studio_agent_matched_pid" ] || apimes_studio_agent_pid=$apimes_studio_agent_matched_pid',
    '    esac',
    ...DARWIN_PS_LSTART
  ]
}

/** Linux reads /proc; macOS needs ps. With `reuseOnToolEvents`, a tool event (`apimes_studio_hook_tool_event`, set by
 *  the hook script) takes the pane's last ps answer for the same PID and launch; every other event asks ps
 *  again (Claude sends SessionStart first and Antigravity sends PreInvocation first), so a reused PID never
 *  inherits an old answer. Needs `buildPosixHookMetadataCacheLines` first. */
export function buildHookProcessCapture(
  options: {
    reuseOnToolEvents?: boolean
    createCacheFile?: boolean
    agentExecutableGlob?: string
  } = {}
): string[] {
  const darwinPs = buildDarwinPsCapture(options.agentExecutableGlob)
  const writeGuard = options.createCacheFile
    ? '[ -z "$apimes_studio_agent_cache" ] || { [ ! -f "$apimes_studio_agent_cache" ] && [ -z "$apimes_studio_agent_record" ]; }'
    : '[ ! -f "$apimes_studio_agent_cache" ]'
  const darwin = options.reuseOnToolEvents
    ? [
        '    apimes_studio_agent_cache= apimes_studio_agent_cached= apimes_studio_agent_header= apimes_studio_agent_key="$apimes_studio_agent_pid ${#APIMES_STUDIO_AGENT_LAUNCH_TOKEN}:${APIMES_STUDIO_AGENT_LAUNCH_TOKEN:-}"',
        // The pane's header cache file holds the record as its second line.
        '    if apimes_studio_hook_cache_file; then',
        '      apimes_studio_agent_cache=$apimes_studio_hook_cache_path',
        '      apimes_studio_hook_cache_read',
        '      apimes_studio_agent_header=$apimes_studio_hook_cache_line apimes_studio_agent_cached=$apimes_studio_hook_cache_agent',
        '    fi',
        `    case "\${apimes_studio_hook_tool_event:-}:$apimes_studio_agent_cached" in "1:$apimes_studio_agent_key {\\"pid\\":$apimes_studio_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\""?*'"}') apimes_studio_agent_process=\${apimes_studio_agent_cached#"$apimes_studio_agent_key "} ;; esac`,
        '    if [ -z "$apimes_studio_agent_process" ]; then',
        ...darwinPs.map((line) => `  ${line}`),
        // Only the hook's own caller (an unwrapped shell's PID is new on every run), and never over another
        // live agent sharing the pane, which would evict it on every switch.
        '      apimes_studio_agent_owner=${apimes_studio_agent_cached%% *}',
        '      case "$apimes_studio_agent_owner" in ""|*[!0-9]*|"$apimes_studio_agent_pid") ;; *) ! kill -0 "$apimes_studio_agent_owner" 2>/dev/null || apimes_studio_agent_cache= ;; esac',
        // A failed ps empties the record, so a later tool event can't reuse another process's answer.
        '      apimes_studio_agent_record=${apimes_studio_agent_process:+"$apimes_studio_agent_key $apimes_studio_agent_process"}',
        `      ${writeGuard} || [ "$apimes_studio_agent_pid" != "\${APIMES_STUDIO_HOOK_AGENT_PID:-}" ] || [ "$apimes_studio_agent_cached" = "$apimes_studio_agent_record" ] || apimes_studio_hook_cache_write "$apimes_studio_agent_cache" "$apimes_studio_agent_header" "$apimes_studio_agent_record"`,
        '    fi'
      ]
    : darwinPs
  return [
    'apimes_studio_agent_process= apimes_studio_agent_pid="${APIMES_STUDIO_HOOK_AGENT_PID:-}"',
    // Field 2 after the command name is ppid; field 20 is the start time in clock ticks since boot.
    'apimes_studio_agent_stat_fields() { apimes_studio_agent_ppid=${2-}; apimes_studio_agent_start=${20-}; }',
    '[ -z "${APIMES_STUDIO_PANE_KEY:-}" ] || case "$apimes_studio_agent_pid" in ""|*[!0-9]*) ;; *)',
    '  if [ -r "/proc/$apimes_studio_agent_pid/stat" ]; then',
    '    apimes_studio_agent_stat= apimes_studio_agent_line= apimes_studio_agent_boot= apimes_studio_agent_start= apimes_studio_agent_ppid= apimes_studio_agent_cmdline=',
    // Read to EOF: a command name may contain a newline, and the strip below takes the last ") ".
    '    while IFS= read -r apimes_studio_agent_line || [ -n "$apimes_studio_agent_line" ]; do apimes_studio_agent_stat="$apimes_studio_agent_stat$apimes_studio_agent_line "; apimes_studio_agent_line=; done 2>/dev/null < "/proc/$apimes_studio_agent_pid/stat"',
    '    apimes_studio_agent_stat_fields ${apimes_studio_agent_stat##*) }',
    // agy runs hooks via `sh -c`; a shell that forks for it leaves $PPID on that short-lived wrapper.
    '    case "${apimes_studio_agent_stat%%) *}" in *" (sh"|*" (dash"|*" (bash"|*" (zsh")',
    '      while IFS= read -r apimes_studio_agent_line || [ -n "$apimes_studio_agent_line" ]; do apimes_studio_agent_cmdline="$apimes_studio_agent_cmdline$apimes_studio_agent_line "; apimes_studio_agent_line=; done 2>/dev/null < "/proc/$apimes_studio_agent_pid/cmdline"',
    '      case "$apimes_studio_agent_cmdline" in *APIMES_STUDIO_HOOK_AGENT_PID=*)',
    '        case "$apimes_studio_agent_ppid" in ""|0|1|*[!0-9]*) ;; *)',
    '          if [ -r "/proc/$apimes_studio_agent_ppid/stat" ]; then',
    '            apimes_studio_agent_pid=$apimes_studio_agent_ppid apimes_studio_agent_stat= apimes_studio_agent_line= apimes_studio_agent_start=',
    '            while IFS= read -r apimes_studio_agent_line || [ -n "$apimes_studio_agent_line" ]; do apimes_studio_agent_stat="$apimes_studio_agent_stat$apimes_studio_agent_line "; apimes_studio_agent_line=; done 2>/dev/null < "/proc/$apimes_studio_agent_pid/stat"',
    '            apimes_studio_agent_stat_fields ${apimes_studio_agent_stat##*) }',
    '          fi ;; esac ;; esac ;; esac',
    '    IFS= read -r apimes_studio_agent_boot 2>/dev/null < /proc/sys/kernel/random/boot_id',
    // A sandbox's own PID namespace numbers this PID, so the host must not look it up. Only the root
    // namespace has kthreadd as PID 2; seeing it and this shell's own PID there saves the readlink fork.
    '    apimes_studio_agent_ns= apimes_studio_agent_kthreadd= apimes_studio_agent_self=',
    '    IFS= read -r apimes_studio_agent_kthreadd 2>/dev/null < /proc/2/comm',
    '    IFS=" " read -r apimes_studio_agent_self apimes_studio_agent_line 2>/dev/null < /proc/self/stat',
    '    [ "$apimes_studio_agent_kthreadd $apimes_studio_agent_self" = "kthreadd $$" ] || apimes_studio_agent_ns=$(readlink /proc/self/ns/pid 2>/dev/null)',
    '    case "$apimes_studio_agent_ns" in "pid:["*"]") apimes_studio_agent_ns=",\\"pidNamespace\\":\\"$apimes_studio_agent_ns\\"" ;; *) apimes_studio_agent_ns= ;; esac',
    '    case "$apimes_studio_agent_start" in ""|*[!0-9]*) ;; *)',
    '      [ -z "$apimes_studio_agent_boot" ] || apimes_studio_agent_process="{\\"pid\\":$apimes_studio_agent_pid,\\"platform\\":\\"linux\\",\\"startTime\\":\\"$apimes_studio_agent_boot:$apimes_studio_agent_start\\"$apimes_studio_agent_ns}" ;; esac',
    // Bash sets OSTYPE on macOS; other shells still ask uname.
    '  elif case "${OSTYPE-}" in darwin*) ;; *) [ "$(uname -s 2>/dev/null)" = Darwin ] ;; esac; then',
    ...darwin,
    '  fi ;;',
    'esac',
    ...buildHookTmuxPaneCapture()
  ]
}

/** A tmux pane's own server, socket and pane id: a hook from inside tmux names a conversation its
 *  server, not the Orca pane, keeps alive; also a lookup hint for the host's attachment check. */
export function buildHookTmuxPaneCapture(): string[] {
  return [
    'apimes_studio_tmux_pane=',
    'case "${TMUX_PANE:-}" in %[0-9]*) [ -z "${TMUX:-}" ] || apimes_studio_tmux_pane="$TMUX_PANE ${TMUX%,*,*}" ;; esac',
    '[ "$apimes_studio_tmux_pane" != "${APIMES_STUDIO_INHERITED_TMUX:-}" ] || apimes_studio_tmux_pane='
  ]
}

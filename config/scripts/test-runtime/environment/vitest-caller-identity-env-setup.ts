// Clear the launching terminal’s inherited Orca identity so test branches depend on fixture env, not which agent launched runner.
// Clear the launching terminal's identity too: macOS /etc/zshrc and /etc/bashrc source /etc/{zsh,bash}rc_$TERM_PROGRAM.
for (const name of [
  'APIMES_STUDIO_AGENT_SESSION_ID',
  'APIMES_STUDIO_STRUCTURED_SESSION',
  'APIMES_STUDIO_WORKTREE_ID',
  'APIMES_STUDIO_WORKSPACE_ID',
  'APIMES_STUDIO_RUNTIME_SOURCE_ID',
  'APIMES_STUDIO_RUNTIME_SOURCE_INCARNATION',
  'APIMES_STUDIO_RUNTIME_SOURCE_PROFILE_PATH',
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'TERM_SESSION_ID'
]) {
  delete process.env[name]
}

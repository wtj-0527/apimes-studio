my $exact = join '|', qw(remote skill-backups profile-merge managed-home-linked managed-home history-copies-kept history-copies-quiet history-copies-oversized history-copies legacy-copy guarded session-copies skill-digests users worktree-trash history-cleanup preparing set-aside-rollouts publishing config-settings-baseline unshare-pending pre-share-db built hook-trust-provenance fence-owner owner copies-trash web-client-files terminal-host sign-in-browser shell-wrapper resource-copies profile-link profile-conflict pi-overlay-manifest opencode-overlay-manifest omp-overlay-migration-complete memory-pilot default-codex-home cli-old cleaned-symlink import staging-recovery backup-recovery skill-extract-recovery wsl-cli wsl old tmp held);
my $prefix = join '|', qw(trash- kept- drain- stage- old- backup- staging- bridge- upload- skill-extract- remove-backup- legacy-account- legacy- tmp- skill-download- save- placement-staging- placement-backup- leftover- copy- recovery-clone- part- neutralizing- link- held- skill-delete- import-);
my $keepjson = qr/^(plugin|catalog|marketplace|recipe|server-sha256sums|terminal-split-activation-.*)$/;
while (<>) {
  # orcaFileName(s) renames its argument itself.
  if (/orcaFileNames?\(|LEGACY_/) { print; next }
  s/\.orca-(?=(?:(?:$prefix)|(?:$exact)(?![a-z]|-[a-z])))/.apimes-studio-/g;
  s/(?<![\w.-])orca-([a-z][a-z0-9-]*)\.(json|db|sqlite|lock|log|txt|jsonl)\b/ do { my ($n,$e)=($1,$2); ($n =~ $keepjson) ? "orca-$n.$e" : "apimes-studio-$n.$e" } /ge;
  print;
}

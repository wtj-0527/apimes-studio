#!/usr/bin/env python3
"""APIMes mechanical renames (PR #33 env vars, #34 on-disk names / ORCAD_, URL schemes, daemon runtime names). Idempotent.
Usage: apimes_rename.py FILE...   (rewrites in place)  |  apimes_rename.py --stdin < in > out"""
import re, subprocess, sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
ENV = re.compile(r'(?<![\w])(?<!secrets\.)(?<!vars\.)ORCA_|(?<=\\n)ORCA_|(?<=\\uE000)ORCA_|(?<=\uE000)ORCA_')
SHORT = ['BROWSER_BLANK_URL','GENERATED_FILE_NAMES','LAYOUT_OWNER_IS_MAIN','PRIVATE_FILES','ROOT_FILES','SESSION_ADDRESS_PREFIX']
SHORT_RE = re.compile(r'(?<![\w])ORCA_(' + '|'.join(SHORT) + r')\b')
KEEP = '\uE001KEEPFORM1\uE001'
def env(s):
    s = s.replace('ORCA_FORM_1_COMMAND', KEEP)
    s = SHORT_RE.sub(r'\1', s)
    s = ENV.sub('APIMES_STUDIO_', s)
    s = s.replace(KEEP, 'ORCA_FORM_1_COMMAND')
    s = s.replace('APIMES_STUDIO_ORCAD_', 'APIMES_STUDIO_DAEMON_')
    s = re.sub(r'(?<![\w])(?<!secrets\.)(?<!vars\.)ORCAD_', 'APIMES_DAEMON_', s)
    return s
# Custom URL schemes (12-12): orca-preview:// and friends show in process arguments and links.
SCHEMES = re.compile(r'(?<![\w-])orca-(preview|media|jira-image|extension-api|plugin-image|plugin-frame|connector-avatar)(?![a-z])')
def schemes(s):
    return SCHEMES.sub(r'apimes-studio-\1', s)
# Daemon runtime names (12-12): files and dirs orcad writes on a host, plus its log, show up in ls/ps.
# Protocol ids (orcad.*.v1), RPC methods, error codes, source paths and desktop-side journals keep orcad.
DOT_NAMES = 'pid|readiness|process\\.json|stop-request|managed-stop-request|stop-command-|startup-qualified|state-restore-stage|activation-transaction|launch-ssh-session'
FILE_NAMES = ('active\\.json|held-fence-tokens\\.json|idle-stop\\.json|machine\\.json|machine\\.arbiter|pending-activation\\.json'
              '|update-notice\\.json|state-mutation\\.lock|state-snapshots|stop-receipts|host-script-')
DAEMON = re.compile(r'(?<![\w-])(?:(\.)orcad(?=-(?:' + DOT_NAMES + r')(?![\w-]))|orcad(?=-(?:' + FILE_NAMES + r')(?![\w-])|\.log\b|\.trace\.ndjson\b))')
# Version slot dirs in tests and fixtures: `orcad-0.1.0+old`, `orcad-${version}`, `orcad-*/`.
SLOT = re.compile(r'(?<![\w-])orcad-(?=v?[0-9]+\.[0-9]|\(\\d|\*/|\$\{(?:version|fullVersion|remoteVersion|[A-D])\})')
# More host and app files (12-13, 王总: rename all of them): slot launchers, the template folder and its manifest,
# the standalone binary, the secret store, the desktop's artifact cache and migration journals, labels.
# Import paths (`./orcad-artifacts`) and source files (`orcad-template-variant.ts`) are left alone.
LITERALS = [
    (re.compile(r'orca-worktree-cow-clone'), 'apimes-studio-worktree-cow-clone'),
    # Packaged files the release brand check refuses: the unpacked CLI entry, SQLite and the native addons.
    (re.compile(r'(?<![\w-])orcad-node-partner-daemon(?![\w-])'), 'apimes-studiod-node-partner-daemon'),
    (re.compile(r'(?<![\w.-])orcad\.libsqlite3\.dylib\b'), 'apimes-studiod.libsqlite3.dylib'),
    (re.compile(r'(?<!\w)orca_(menu_dead_key|history_swipe|shipit_scheduling|windows_(?:notifications|power|registry|security))(?!\w)'), r'apimes_studio_\1'),
    (re.compile(r'\.orca-(memories-migration|pending-commit\.json|outbound|owned|empty|cow-stage|hook-curl)\b'), r'.apimes-studio-\1'),
    (re.compile(r'\.orcad-(probe|launch\.lock|launch-boot-)'), r'.apimes-studiod-\1'),
    (re.compile(r'(?<![\w.-])orcad(-server|-boot)?\.js\b'), r'apimes-studiod\1.js'),
    (re.compile(r'(?<![\w.:-])orcad-template(?=\.json\b|[^\w.-]|$)', re.M), 'apimes-studiod-template'),
    (re.compile(r'(?<![\w/.-])orcad-artifacts(?![\w.-])'), 'apimes-studiod-artifacts'),
    (re.compile(r'(?<![\w-])orcad-secret-store-(?=\$\{|\*)'), 'apimes-studiod-secret-store-'),
    (re.compile(r'(?<![\w-])orcad-migration-(blobs|cutovers)(?![\w])'), r'apimes-studiod-migration-\1'),
    (re.compile(r'(?<![\w-])\.orcad-(compile-cache|migration-staging|browser)(?![\w-])'), r'.apimes-studiod-\1'),
    (re.compile(r'`orca-orcad-\$\{'), '`apimes-studiod-${'),
    # Standalone binary and the server-artifact slot folder (`<app root>/orcad/`).
    (re.compile(r"(?<![\w.-])orcad\.exe\b"), 'apimes-studiod.exe'),
    (re.compile(r'\\\\orcad\.exe'), r'\\\\apimes-studiod.exe'),
    (re.compile(r"(STANDALONE_POSIX_EXECUTABLE = |SLOT_DIR = |pathExists\(|pathExists\('apimes-studiod'\)\)\n\s+\? |basename\(binaryPath\) === |\(filename === |'apimes-studiod\.exe' : |STANDALONE_TARBALL_CORE_ARTIFACTS: readonly string\[\] = \[\n  |rel of \[)'orcad'"), r"\1'apimes-studiod'"),
    (re.compile(r"(join\((?:options\.appRoot|appRoot|topDir|slot)|joinRemotePath\((?:host, remoteInstallDir|slot\.host, slotDir)), 'orcad'"), r"\1, 'apimes-studiod'"),
    (re.compile(r'\$\{SLOT_DIR\}/orcad"'), '${SLOT_DIR}/apimes-studiod"'),
    (re.compile(r'`orcad\$\{exeSuffix\}`'), '`apimes-studiod${exeSuffix}`'),
    (re.compile(r'(\((?:\?:)?)orcad\|rg\|'), r'\1apimes-studiod|rg|'),
    (re.compile(r'`orcad\$\{exe(Suffix)?\}`'), r'`apimes-studiod${exe\1}`'),
    (re.compile(r"toContain\('orcad'\)"), "toContain('apimes-studiod')"),
    (re.compile(r"(?<=')orcad/(?=(?:apimes-studiod|daemon-entry|\.version|\.runtime-node|out/)[\w./-]*')"), 'apimes-studiod/'),
    (re.compile(r"('targets', 'darwin-arm64', )'orcad'"), r"\1'apimes-studiod'"),
    (re.compile(r'Release archive (orcad/)'), 'Release archive apimes-studiod/'),
    (re.compile(r'executable orcad/\$\{rel\}'), 'executable apimes-studiod/${rel}'),
]
def daemon(s):
    if 'apimes-rename: keep legacy orcad names' in s:
        return s
    s = s.replace("dirPrefix: 'orcad',", "dirPrefix: 'apimes-studiod',")
    s = SLOT.sub('apimes-studiod-', s)
    for pattern, name in LITERALS:
        s = pattern.sub(name, s)
    return DAEMON.sub(r'\1apimes-studiod', s)
def data(s):
    p = subprocess.run(['perl', os.path.join(HERE, 'rename-data.pl')], input=s.encode(), capture_output=True, check=True)
    return p.stdout.decode()
def rename(s):
    if s.startswith('// apimes-rename: keep plugin CLI protocol'):
        return s
    return daemon(schemes(data(env(s))))
if __name__ == '__main__':
    if sys.argv[1:] == ['--stdin']:
        sys.stdout.write(rename(sys.stdin.read()))
    else:
        for f in sys.argv[1:]:
            try: s = open(f, encoding='utf-8').read()
            except (UnicodeDecodeError, IsADirectoryError, FileNotFoundError): continue
            n = rename(s)
            if n != s: open(f, 'w', encoding='utf-8').write(n)

#!/usr/bin/env python3
"""Mes mechanical renames (PR #33 env vars, #34 on-disk names / ORCAD_, URL schemes, daemon runtime names). Idempotent.
Usage: mes_rename.py FILE...   (rewrites in place)  |  mes_rename.py --stdin < in > out"""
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
def daemon(s):
    if 'mes-rename: keep legacy orcad names' in s:
        return s
    s = s.replace("dirPrefix: 'orcad',", "dirPrefix: 'apimes-studiod',")
    s = SLOT.sub('apimes-studiod-', s)
    return DAEMON.sub(r'\1apimes-studiod', s)
def data(s):
    p = subprocess.run(['perl', os.path.join(HERE, 'rename-data.pl')], input=s.encode(), capture_output=True, check=True)
    return p.stdout.decode()
def rename(s):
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

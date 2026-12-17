"""Audit tracked paths, binary payloads and source without trusting a previous scan."""
import collections
import hashlib
import os
import pathlib
import re
import subprocess
import sys

TOKEN = re.compile(b"or" + b"ca", re.I)
MENTION = re.compile(b"@" + TOKEN.pattern + b"-bots", re.I)
# Exact path and complete line. Preserve required attribution in the vendored grammar.
ATTRIBUTION = (
    "examples/plugins/or" "ca-gleam-syntax/syntaxes/gleam-LICENSE.txt",
    b"Modifications by Or" b"ca: JSON formatting; the $schema key is removed.",
)


# The callback scheme is also accepted by deployed clients. The key prefix is
# part of both token authentication and redaction of existing secrets.
COMPATIBILITY = {
    ("cloud/apps/connector/src/github-auth.ts",
     b"  returnScheme?: 'apimes-studio' | 'or" b"ca'"): "callback-scheme",
    ("cloud/apps/connector/src/github-config.ts",
     b"      CONNECTOR_RETURN_SCHEME: z.enum(['apimes-studio', 'or" b"ca']).optional(),"): "callback-scheme",
    ("cloud/packages/connector-contract/src/webhook-names.ts",
     b"export const WEBHOOK_KEY_PREFIX = 'or" b"cawh_'"): "webhook-key",
    ("cloud/packages/connector-contract/src/webhook-names.ts",
     b"export const WEBHOOK_KEY_PATTERN = /^or" b"cawh_[A-Za-z0-9_-]{43}$/"): "webhook-key",
}


def category(path, line):
    if (path, line) in COMPATIBILITY:
        return COMPATIBILITY[path, line]
    if MENTION.search(line):
        return "github-mention"
    if (path, line) == ATTRIBUTION:
        return "attribution"
    if (path == "src/shared/agent-session/identity/or" "ca-session-address-prefix.ts"
            and line == b"  : 'or" b"ca_session_id:'"):
        return "upstream-test-address"
    if re.search(rb"writeText|clipboard|copyTo", line, re.I):
        return "clipboard"
    if b"://" in line:
        return "links"
    if "/i18n/" in path or "/locales/" in path:
        return "translations"
    if re.search(r"\.test\.|/tests?/|^tests/", path):
        return "tests"
    if path.startswith("docs/"):
        return "documentation"
    if path.startswith(("config/", "resources/", "Casks/")):
        return "distribution"
    return "/".join(path.split("/")[:2]) if path.startswith("src/") else "other"


def audit():
    counts = collections.Counter()
    files = subprocess.check_output(["git", "ls-files", "-z", "--cached"]).split(b"\0")
    verbose = "--list" in sys.argv

    def record(kind, path, number):
        counts[kind] += 1
        if verbose or counts[kind] <= 3:
            print(f"{path}:{number} [{kind}]")

    for raw in files:
        if not raw:
            continue
        path = os.fsdecode(raw)
        if TOKEN.search(raw):
            record("path", path, 0)
        file = pathlib.Path(path)
        data = os.readlink(raw) if file.is_symlink() else file.read_bytes()
        if not TOKEN.search(data):
            continue
        if b"\0" in data:
            if (path == "docs/assets/readme-features/design-mode.poster.jpg"
                    and hashlib.sha256(data).hexdigest() ==
                    "1e97c8258bd528fcf19eff11ac2569bdf1d78d81b7c9ea188e7899194d7046b6"):
                record("jpeg-compressed-bytes", path, 0)
            else:
                record("binary", path, 0)
            continue
        for number, line in enumerate(data.splitlines(), 1):
            if TOKEN.search(line):
                record(category(path, line), path, number)

    print(f"{len(files)-1} tracked entries")
    for kind, total in counts.most_common():
        print(f"{kind}: {total}")
    reviewed = {"attribution", "jpeg-compressed-bytes", "upstream-test-address"}
    return bool(counts.keys() - reviewed - set(COMPATIBILITY.values()))


if __name__ == "__main__":
    sys.exit(audit())

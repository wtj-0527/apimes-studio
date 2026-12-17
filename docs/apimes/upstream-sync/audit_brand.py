"""Audit tracked paths, binary payloads and source without trusting a previous scan."""
import collections
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys

import brand_internal

TOKEN = re.compile(b"or" + b"ca", re.I)
MENTION = re.compile(b"@" + TOKEN.pattern + b"-bots", re.I)
# Exact path and complete line. Preserve required attribution in the vendored grammar.
ATTRIBUTION = (
    "examples/plugins/or" "ca-gleam-syntax/syntaxes/gleam-LICENSE.txt",
    b"Modifications by Or" b"ca: JSON formatting; the $schema key is removed.",
)


# The callback scheme is also accepted by deployed clients. The key prefix is
# part of both token authentication and redaction of existing secrets.
# Deployed peers validate both signed audiences. The negative test rejects a connector token.
LOGIN_PATH = "cloud/packages/connector-contract/src/connect-login-seal.ts"
LOGIN_INFO = b"const INFO = Buffer.from('or" b"ca connect login v1')"
LOGIN_USE = b"    hkdfSync('sha256', diffieHellman({ privateKey, publicKey }), salt, INFO, KEY_BYTES)"


def login_info_line(path, data):
    if path != LOGIN_PATH:
        return None
    lines = data.splitlines()
    if lines.count(LOGIN_INFO) == lines.count(LOGIN_USE) == 1 and data.count(b"INFO") == 2:
        return lines.index(LOGIN_INFO) + 1


MODEL_PATH = "src/main/agent-cli-update/agent-cli-model-requirements.ts"
MODEL_URL = (b"  'https://raw.githubusercontent.com/stablyai/or"
             b"ca/main/src/main/agent-cli-update/agent-cli-model-requirements.json'")


def model_source_line(path, data):
    if path != MODEL_PATH:
        return None
    lines = data.splitlines()
    declaration = b"const LIST_URL ="
    if lines.count(declaration) == 1:
        start = lines.index(declaration)
        if lines[start + 1:start + 2] == [MODEL_URL]:
            return start + 2
    return None


PLUGIN_CHANNELS = {
    "src/shared/plugins/catalog/plugin-marketplace.ts": ("OFFICIAL", "plugins"),
    "src/shared/plugins/catalog/plugin-install-link.ts": ("COMMUNITY", "community-plugins"),
}


def channel_url_line(path, data):
    if path not in PLUGIN_CHANNELS:
        return None
    name, repository = PLUGIN_CHANNELS[path]
    declaration = (
        f"export const {name}_MARKETPLACE_GIT_SOURCE: PluginMarketplaceGitSource = {{",
        "  kind: 'git',",
        "  url: 'https://github.com/stablyai/or" + f"ca-{repository}.git',",
        "  ref: 'main'",
        "}",
    )
    lines = data.splitlines()
    expected = [line.encode() for line in declaration]
    if lines.count(expected[0]) == 1:
        start = lines.index(expected[0])
        if lines[start:start + len(expected)] == expected:
            return start + 3
    return None


SCHEMA_IDS = {
    f"docs/schemas/plugins/{filename}":
        f"https://raw.githubusercontent.com/stablyai/{TOKEN.pattern.decode()}/main/docs/schemas/plugins/{filename}"
    for filename in ("or" "ca-plugin.v2.schema.json", "or" "ca-catalog.v2.schema.json")
}

COMPATIBILITY = {
    **{(path, f'  "$id": "{url}",'.encode()): "schema-identity" for path, url in SCHEMA_IDS.items()},
    ("src/main/plugins/catalog/plugin-kill-list-service.ts",
     b"export const PLUGIN_KILL_LIST_URL = 'https://or" b"ca.dev/plugins/kill-list.json'"): "plugin-revocations",
    ("cloud/packages/connector-contract/src/wake-messages.ts",
     b"export const CONNECTOR_WAKE_TOKEN_AUDIENCE = 'or" b"ca-connector-wake'"): "wake-audience",
    ("cloud/packages/connector-contract/src/wake-messages.ts",
     b"export const CONNECTOR_WAKE_ADMIN_AUDIENCE = 'or" b"ca-connector-wake-admin'"): "wake-audience",
    ("cloud/apps/connector-wake/test/auth.test.ts",
     b"    .setAudience('or" b"ca-connector-wake-admin')"): "wake-audience",
    ("cloud/apps/connector-wake/test/auth.test.ts",
     b"    expect(await verifyWakeToken(env, await mintWake(privateKey, host, { audience: 'or"
     b"ca-connector' }))).toEqual({ ok: false, reason: 'invalid', code: 'aud' })"): "wake-audience",
    ("src/main/window/clipboard/clipboard-remote-file-staging.ts",
     b"const REMOTE_CLIPBOARD_LEGACY_PREFIX = 'or" b"ca-clipboard-file-'"): "staging-cleanup",
    ("cloud/apps/connector/src/github-auth.ts",
     b"  returnScheme?: 'apimes-studio' | 'or" b"ca'"): "callback-scheme",
    ("cloud/apps/connector/src/github-config.ts",
     b"      CONNECTOR_RETURN_SCHEME: z.enum(['apimes-studio', 'or" b"ca']).optional(),"): "callback-scheme",
    ("cloud/packages/connector-contract/src/webhook-names.ts",
     b"export const WEBHOOK_KEY_PREFIX = 'or" b"cawh_'"): "webhook-key",
    ("cloud/packages/connector-contract/src/webhook-names.ts",
     b"export const WEBHOOK_KEY_PATTERN = /^or" b"cawh_[A-Za-z0-9_-]{43}$/"): "webhook-key",
}


# Keep these direct children in sync with audit_catalogs.mjs.
CATALOGS = {
    "mobile/src/i18n/locales", "src/renderer/src/i18n/locales",
    "mobile/src/i18n/apimes-locale-fill", "src/shared/branding/apimes-locale-fill",
}
LEGACY = TOKEN.pattern
SOURCE = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")
REVIEWED = {
    "login-protocol", "model-compatibility", "plugin-channel", "rendered-brand", "verified-help", "machine-name", "test-description", "word-boundary", "reader-fixture", "rendered-catalog", "css-identifier", "attribution", "jpeg-compressed-bytes", "upstream-test-address",
    "source-path", "module-reference", "identifier", "catalog", *brand_internal.INTERNAL_KINDS,
    "relay-protocol", "migration-protocol", "type-reference", "translated-fallback", "historical-session-id", "timing-evidence", "upstream-evidence", "shell-local", "cli-usage", "sidebar-fixture-id", "protocol-field", *COMPATIBILITY.values(),
}


def path_category(path):
    if path.casefold() in {"casks/or" "ca.rb", "casks/or" "ca@rc.rb"}:
        return "upstream-cask"
    if MENTION.search(os.fsencode(path)):
        return "github-mention"
    # Only the daemon namespace segment is internal. Check the remaining path independently.
    path = re.sub(r"^src/main/(?:wsl/|runtime/rpc/methods/)?"
                  + LEGACY.decode() + r"d/", "src/main/", path)
    path = path.replace("src/main/ipc/runtime-environments/managed-" + LEGACY.decode() + "d/",
                        "src/main/ipc/runtime-environments/")
    if (path.startswith(("src/", "mobile/src/", "tests/"))
            and path.endswith(SOURCE)
            and re.fullmatch(r"[a-z0-9_./-]+", path)
            and all(re.match(rb"d?[-.]", os.fsencode(path)[m.end():])
                    for m in TOKEN.finditer(os.fsencode(path)))):
        return "source-path"
    return "path"


def catalog_category(line):
    try:
        entry = json.loads(b"{" + line.strip().removesuffix(b",") + b"}", object_pairs_hook=list)
    except ValueError:
        return "translations"
    if len(entry) != 1:
        return "translations"
    key, value = entry[0]
    if not isinstance(value, str):
        return "translations"
    raw = value.encode()
    if MENTION.search(raw) or MENTION.search(key.encode()):
        return "github-mention"
    if any(m.group() not in (LEGACY, LEGACY.title(), LEGACY.upper())
           for m in TOKEN.finditer(key.encode())):
        return "translations"
    # Only accept substitutions guaranteed by the catalog postprocessor.
    remaining = re.sub(rb"\bOr" rb"ca\b|\bOR" rb"CA\b(?!-)", b"", raw)
    remaining = re.sub(rb"\b" + LEGACY + rb"(?:://|\.yaml\b)", b"", remaining)
    return "translations" if TOKEN.search(remaining) else "catalog"


def source_category(line):
    if any(m.group() not in (LEGACY, LEGACY.title(), LEGACY.upper())
           for m in TOKEN.finditer(line)):
        return None
    if re.fullmatch(rb"""\s*(?:import(?: [\w {},*$]+ from)?|export [\w {},*$]+ from|} from) ['"](?:\.{1,2}/|@"""
                    + LEGACY + rb"""/)[\w./-]+['"];?\s*""", line):
        return "module-reference"
    if re.fullmatch(rb"\s*(?:creator_)?" + LEGACY + rb"_session_id\??:\s*string[;,]?\s*", line):
        return "protocol-field"
    if re.search(rb"""['"`#\\]|//|/\*|</|>\s*\w+\s*<""", line):
        return None
    # Require code syntax and a conventional identifier at every hit.
    if not re.search(rb"[:=(),{}.]|\b(?:type|interface|class|import|return)\s", line):
        return None
    for match in TOKEN.finditer(line):
        before, after = line[:match.start()], line[match.end():]
        name = match.group()
        if name in (LEGACY, LEGACY.title()):
            if not re.match(rb"d?[A-Z]|d?_", after) and not (
                    name == LEGACY.title() and re.search(rb"[a-z]$", before)):
                return None
        elif name != LEGACY.upper() or not after.startswith(b"_"):
            return None
    return "identifier"


# Exact synthetic IDs from sidebar-list-golden-store.test-fixture.ts.
SIDEBAR_KEY = re.compile(
    rb"(?<![\w-])(?:project:p-" + LEGACY + rb"|"
    + LEGACY + rb"::/(?:w/(?:feat-[abc]|Zeta)|" + LEGACY + rb")|"
    + LEGACY + rb"-ssh::/(?:w/remote-x|" + LEGACY + rb"-ssh))(?![\w/-])"
)


SIDEBAR_REPO_HEADER = re.compile(
    rb'^HEADER key=project:p-' + LEGACY + rb' label="' + LEGACY +
    rb'" count=[1-9][0-9]* tone="text-foreground" icon=FolderTree repo=' +
    LEGACY + rb'(?:-ssh)? projectGroupDepth=[01] (?=hostCounts=)'
)


def sidebar_fixture(path, line):
    if not re.fullmatch(
        r"src/renderer/src/components/sidebar/__goldens__/sidebar-list(?:-stamp-order)?/[\w-]+\.txt",
        path,
    ):
        return False
    if not re.match(rb"(?:ITEM|HEADER|PREFERRED|cmd1-9|visible:|SECTION|selectionOrder:|cmd|--) ", line):
        return False
    residual = SIDEBAR_KEY.sub(b"", SIDEBAR_REPO_HEADER.sub(b"", line))
    return residual != line and not TOKEN.search(residual)


CSS_ID = LEGACY + rb"-[a-z][a-z0-9-]*"
CSS_CLASS = re.compile(rb"[a-z. #-]*\." + CSS_ID + rb"(?:[.:][a-z-]+)*\s*[{,]")
CSS_PROPERTY = re.compile(rb"--" + CSS_ID + rb":\s*(?:#[a-fA-F0-9]{3,8}|[0-9.]+(?:px|rem|%)?);")
CSS_USE = re.compile(rb"[a-z-]+:\s*var\(--" + CSS_ID + rb"(?:,\s*[0-9.]+px)?\);")


def css_identifier(line):
    text = line.strip()
    if CSS_PROPERTY.fullmatch(text) or CSS_USE.fullmatch(text):
        return True
    return bool(CSS_CLASS.fullmatch(text) and len(TOKEN.findall(text)) == 1)


RPC_METHOD = re.compile(
    LEGACY + rb"Account\.(?:selectOrg|signIn\.(?:cancel|complete|start|wait)|signOut|status|subscribe|unsubscribe)"
    + rb"|" + LEGACY + rb"d\.(?:terminalCensus|migration\.(?:abortCatalog(?:ByReference)?|catalogState|commitCatalog|stageBlobChunk|stageCatalog|stageSnapshotChunk))"
    + rb"|skills\.(?:autoUpdate|execute|plan)Bundled" + LEGACY.title()
    + rb"|workspaceCleanup\.(?:(?:deleteOld|old)" + LEGACY.title() + rb"Chats|" + LEGACY + rb"ChatHistoryDiskUsage)"
)


def protocol_method(path, line):
    if path == "src/main/runtime/rpc/callers/teammate-method-classes.json":
        match = re.fullmatch(rb'"([\w.]+)",?', line)
    elif path == "src/shared/rpc-contract/rpc-params-catalog.generated.ts":
        match = re.fullmatch(rb"'([\w.]+)': (?:null|[A-Z]\w*(?:Schema|Params)),?", line)
    else:
        return False
    return bool(match and RPC_METHOD.fullmatch(match[1]))


READER_RECORD = (
    "src/main/runtime/rpc/methods/structured-sessions/protocol/"
    "structured-agent-session-released-reader-record.test-fixture.json"
)
RECORD_ID = LEGACY + rb":1800000000000-[0-9a-f]{32}"
RECORD_IMAGE = rb"file:///device/" + LEGACY + rb"%3A1800000000000-[0-9a-f]{32}-[0-9]+\.png"
READER_FIELDS = re.compile(
    rb'(?:(?:"id": )?"' + RECORD_ID + rb'"(?:: \[\]?)?'
    + rb'|\["' + RECORD_ID + rb'", "Your message was not sent\."\]'
    + rb'|(?:"url": )?"' + RECORD_IMAGE + rb'"),?'
)


FRAME_TOKENS = pathlib.Path(__file__).resolve().parents[3] / "src/shared/plugins/frames/plugin-panel-design-tokens.ts"
FRAME_ROWS = {
    b"| `--" + TOKEN.pattern + b"-" + name + b"` | `--" + name + b"` |"
    for name in re.findall(rb"^  '--([a-z][a-z0-9-]*)',?$", FRAME_TOKENS.read_bytes(), re.M)
}


def category(path, line, literal=False, internal=None):
    if path == "docs/reference/plugin-theme-tokens.md" and line in FRAME_ROWS:
        return "css-identifier"
    if protocol_method(path, line.strip()):
        return "internal-protocol"
    if path == READER_RECORD and READER_FIELDS.fullmatch(line.strip()):
        return "reader-fixture"
    if (path, line) in COMPATIBILITY:
        return COMPATIBILITY[path, line]
    if MENTION.search(line):
        return "github-mention"
    if path.endswith(".css") and css_identifier(line):
        return "css-identifier"
    if sidebar_fixture(path, line):
        return "sidebar-fixture-id"
    if (path, line) == ATTRIBUTION:
        return "attribution"
    if (path == "src/shared/agent-session/identity/or" "ca-session-address-prefix.ts"
            and line == b"export const LEGACY_SESSION_PREFIX = 'or" b"ca_session_id:'"):
        return "upstream-test-address"
    if path == "src/renderer/src/i18n/en-runtime-required.json" or (
            path.endswith(".json") and path.rpartition("/")[0] in CATALOGS):
        return catalog_category(line)
    if re.search(rb"writeText|clipboard|copyTo|\bcopy\s*(?:\(|=|:)", line, re.I):
        return "clipboard"
    if re.search(rb"console\.|throw |title:|message:|label:|stdout|stderr|notify", line, re.I):
        return "output"
    if b"://" in line:
        return "links"
    if literal or b"`" in line or b"${" in line:
        return "dynamic"
    if internal:
        return internal
    if path.endswith(SOURCE):
        kind = source_category(line)
        if kind:
            return kind
    if re.search(rb"\b" + LEGACY + rb"(?:-ide)?\s+(?:--?|[a-z])", line):
        return "command-or-copy"
    if "/i18n/" in path or "/locales/" in path:
        return "translations"
    if re.search(r"\.test\.|/tests?/|^tests/", path):
        return "tests"
    if path.startswith("docs/"):
        return "documentation"
    if path.startswith(("config/", "resources/", "Casks/")):
        return "distribution"
    return "/".join(path.split("/")[:2]) if path.startswith("src/") else "other"


def tracked_reference(path, line, tracked):
    if path in {"config/main-blocking-helper-baseline.txt", "config/main-sync-fs-baseline.txt"}:
        line, _, note = line.partition(b" # ")
        if TOKEN.search(note):
            return False
        match = re.fullmatch(rb"[1-9][0-9]* (src/(?:main|shared|daemon|preload)/[a-z0-9_./-]+\.ts)", line)
        return bool(match and match[1] in tracked and path_category(os.fsdecode(match[1])) == "source-path")
    return False


def audit():
    counts = collections.Counter()
    files = subprocess.check_output(["git", "ls-files", "-z", "--cached"]).split(b"\0")
    tracked = frozenset(files)
    verbose = "--list" in sys.argv
    source = json.loads(subprocess.check_output(
        ["node", str(pathlib.Path(__file__).with_name("brand_source.mjs"))],
        input=json.dumps([os.fsdecode(raw) for raw in files if raw]).encode()
    ))

    def record(kind, path, number):
        counts[kind] += 1
        if verbose or counts[kind] <= 3:
            print(f"{path}:{number} [{kind}]")

    for raw in files:
        if not raw:
            continue
        path = os.fsdecode(raw)
        if TOKEN.search(raw):
            record(path_category(path), path, 0)
        file = pathlib.Path(path)
        if file.is_symlink():
            if TOKEN.search(os.readlink(raw)):
                record("symlink-target", path, 0)
            continue
        parsed = source.get(path, {})
        for number in parsed.get("assembled", []):
            record("assembled-output", path, number)
        for number in parsed.get("inherited", []):
            record("interpolated-reference", path, number)
        data = file.read_bytes()
        if path in SCHEMA_IDS:
            expected = SCHEMA_IDS[path]
            if (json.loads(data).get("$id") != expected or data.count(b'"$id"') != 1):
                record("changed-schema-identity", path, 0)
        login_line = login_info_line(path, data)
        if path == LOGIN_PATH and not login_line:
            record("changed-login-protocol", path, 0)
        model_line = model_source_line(path, data)
        if path == MODEL_PATH and not model_line:
            record("changed-model-source", path, 0)
        channel_line = channel_url_line(path, data)
        if path in PLUGIN_CHANNELS and not channel_line:
            record("changed-plugin-channel", path, 0)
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
        literal = False
        internal = brand_internal.internal_lines(path, data)
        for number, line in enumerate(data.splitlines(), 1):
            if TOKEN.search(line):
                kind = category(path, line, literal, internal.get(number))
                if tracked_reference(path, line, tracked):
                    kind = "source-path"
                syntax = parsed.get(str(number))
                if syntax == "rendered-catalog":
                    if kind == "translations":
                        kind = syntax
                elif kind != "github-mention" and syntax in {"relay-protocol", "migration-protocol", "type-reference", "rendered-brand", "verified-help", "machine-name", "word-boundary", "source-comment", "module-specifier", "cli-usage", "shell-local", "historical-session-id", "timing-evidence", "upstream-evidence", "translated-fallback"}:
                    kind = syntax
                elif syntax and kind not in {"github-mention", "clipboard", "output", "links", "dynamic"}:
                    kind = syntax
                if number == login_line and not literal:
                    kind = "login-protocol"
                if number == model_line:
                    kind = "model-compatibility"
                record("plugin-channel" if number == channel_line else kind, path, number)
            if path.endswith(SOURCE) and b"`" in line and not (
                    not literal and line.lstrip().startswith(b"//")):
                if line.replace(b"\\`", b"").count(b"`") % 2:
                    literal = not literal

    print(f"{len(files)-1} tracked entries")
    for kind, total in counts.most_common():
        print(f"{kind}: {total}")
    blocked = sum(total for kind, total in counts.items() if kind not in REVIEWED)
    print(f"{blocked} blocking findings")
    return bool(blocked)


if __name__ == "__main__":
    sys.exit(audit())

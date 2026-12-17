import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from brand_internal import internal_lines
from audit_brand import LOGIN_PATH, login_info_line, SCHEMA_IDS
from audit_brand import MODEL_PATH, model_source_line
from audit_brand import PLUGIN_CHANNELS, channel_url_line, READER_RECORD, REVIEWED, category, path_category, tracked_reference


class BrandAuditTest(unittest.TestCase):
    def test_login_domain_separation_is_not_a_command(self):
        root = Path(__file__).resolve().parents[3]
        data = (root / LOGIN_PATH).read_bytes()
        value = bytes.fromhex("6f726361") + b" connect login v1"
        line = login_info_line(LOGIN_PATH, data)
        self.assertEqual(data.splitlines()[line - 1], b"const INFO = Buffer.from('" + value + b"')")
        self.assertIsNone(login_info_line("cli.ts", data))
        for i in range(len(value)):
            changed = value[:i] + bytes([value[i] ^ 1]) + value[i+1:]
            self.assertIsNone(login_info_line(LOGIN_PATH, data.replace(value, changed)))
        self.assertIsNone(login_info_line(LOGIN_PATH, data + b"\nconsole.log(INFO)"))
        for sink in (b"console.log", b"clipboard.writeText", b"exec"):
            output = sink + b"('" + value + b"')"
            self.assertNotIn(category(LOGIN_PATH, output), REVIEWED)

    def test_frame_token_pair_requires_exact_api_mapping(self):
        path = "docs/reference/plugin-theme-tokens.md"
        row = b"| `--or" b"ca-background` | `--background` |"
        self.assertEqual(category(path, row), "css-identifier")
        for bad in (row + b" copy", row.replace(b"--background", b"--card"),
                    row.replace(b"background", b"unknown"), b"https://" + row):
            self.assertNotIn(category(path, bad), REVIEWED)
        self.assertNotIn(category("help.md", row), REVIEWED)


    def test_published_schema_identity_is_not_an_editor_link(self):
        root = Path(__file__).resolve().parents[3]
        for path, url in SCHEMA_IDS.items():
            filename = Path(path).name
            identity = f'  "$id": "{url}",'.encode()
            self.assertEqual(json.loads((root / path).read_text())["$id"], url)
            self.assertEqual(category(path, identity), "schema-identity")
            self.assertNotIn(category("guide.md", identity), REVIEWED)
            for changed in (identity.replace(b"$id", b"$schema"), identity.replace(b"/main/", b"/next/"),
                            identity.replace(b"stablyai", b"other")):
                self.assertNotIn(category(path, changed), REVIEWED)
            guide = "plugin-manifest" if "-plugin." in filename else "plugin-catalog"
            text = (root / "docs/reference" / (guide + ".md")).read_text()
            self.assertIn(f'"$schema": "https://raw.githubusercontent.com/wtj-0527/apimes-studio/main/{path}"', text)
            self.assertNotIn(url, text)

    def test_model_feed_is_pinned_to_its_declaration(self):
        data = (Path(__file__).resolve().parents[3] / MODEL_PATH).read_bytes()
        self.assertIsNotNone(model_source_line(MODEL_PATH, data))
        self.assertIsNone(model_source_line("other.ts", data))
        for old in [b"LIST_URL", b"raw.githubusercontent.com", b"stablyai", b"/main/",
                    b"agent-cli-model-requirements.json"]:
            self.assertIsNone(model_source_line(MODEL_PATH, data.replace(old, b"other")))

    def test_catalog_declarations_are_exact(self):
        for path in PLUGIN_CHANNELS:
            data = (Path(__file__).resolve().parents[3] / path).read_bytes()
            self.assertIsNotNone(channel_url_line(path, data))
            for old, new in [(b"stablyai/", b"other/"), (b"-plugins.git", b"-plugins2.git"),
                             (b"ref: 'main'", b"ref: 'next'"), (b"_GIT_SOURCE:", b"_OTHER:")]:
                self.assertIsNone(channel_url_line(path, data.replace(old, new)))
            self.assertIsNone(channel_url_line("other.ts", data))

    def test_plugin_revocation_origin_is_exact(self):
        path = "src/main/plugins/catalog/plugin-kill-list-service.ts"
        line = b"export const PLUGIN_KILL_LIST_URL = 'https://or" b"ca.dev/plugins/kill-list.json'"
        source = Path(__file__).resolve().parents[3] / path
        self.assertEqual(source.read_bytes().splitlines().count(line), 1)
        self.assertEqual(category(path, line), "plugin-revocations")
        self.assertNotIn(category("other.ts", line), REVIEWED)
        for change in (line.replace(b"KILL_LIST", b"STATS"), line.replace(b".dev", b".dev.invalid"),
                       line.replace(b"kill-list", b"stats"), line + b"; copy(PLUGIN_KILL_LIST_URL)"):
            self.assertNotIn(category(path, change), REVIEWED)


    def test_historical_session_fields_require_original_bytes(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "tests/tools/benchmarks/results/terminal-perf-baseline-2026-07-02T07-23-46-933Z.json"
        root = script.parents[3]
        def scan(directory):
            return json.loads(subprocess.check_output(
                ["node", str(script)], cwd=directory, input=json.dumps([path]).encode()
            ))[path]
        result = scan(root)
        self.assertEqual(list(result.values()), ["historical-session-id"] * 30)
        with tempfile.TemporaryDirectory() as directory:
            copy = Path(directory, path)
            copy.parent.mkdir(parents=True)
            copy.write_bytes((root / path).read_bytes() + b" ")
            self.assertEqual(scan(directory), {})

    def test_timing_requires_matching_measured_session_and_log(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "tests/tools/benchmarks/results/terminal-perf-fix-abdf-2026-07-02T07-59-11-820Z.json"
        tree = ("11111111-1111-4111-8111-111111111111::C:/Users/sample/"
                "AppData/Local/Temp/or" "ca-termperf-a1b2c3/repo")
        terminal = tree + "@@1234abcd"
        timing = (f"[pty-spawn-timing] id={terminal} total=9ms preflight=1ms auth=1ms "
                  "host_env=1ms options=1ms provider_spawn=5ms daemon=true reattach=false")
        sample = {"worktreeId": tree, "ptyId": terminal}
        record = {
            "scenarios": {"workspace-switch": {"samples": [sample]}},
            "finalDiagnostics": {"ptySessions": {"value": [{"id": terminal}]}},
            "appLogsTail": [{"line": timing}], "ptySpawnTimings": [timing],
            "message": terminal
        }
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, path)
            source.parent.mkdir(parents=True)

            def scan(data):
                source.write_text(json.dumps(data, indent=2))
                return json.loads(subprocess.check_output(
                    ["node", str(script)], cwd=root, input=json.dumps([path]).encode()
                ))[path]

            result = scan(record)
            self.assertEqual(list(result.values()), ["timing-evidence"] * 5)
            self.assertNotIn(str(len(source.read_text().splitlines()) - 1), result)
            for changed in (
                {"ptySpawnTimings": []},
                {"appLogsTail": [{"line": timing + " copy"}]},
                {"ptySpawnTimings": [timing + " copy"], "appLogsTail": [{"line": timing + " copy"}]},
                {"finalDiagnostics": {"ptySessions": {"value": [{"id": terminal + "0"}]}}},
                {"scenarios": {"workspace-switch": {"samples": [dict(sample, worktreeId=tree + "/..")]}}},
            ):
                self.assertEqual(scan({**record, **changed}), {})

    def test_relay_protocol_requires_exact_rpc_and_owner(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "src/main/ssh/legacy-relay/cli/legacy-relay-cli-server.ts"
        content = (script.parents[3] / path).read_text()
        with tempfile.TemporaryDirectory() as root:
            file = Path(root, path)
            file.parent.mkdir(parents=True)
            def count(text):
                file.write_text(text)
                result = json.loads(subprocess.check_output(
                    ["node", str(script)], cwd=root, input=json.dumps([path]).encode()
                ))[path]
                return list(result.values()).count("relay-protocol")
            self.assertEqual(count(content), 2)
            self.assertEqual(count(content.replace("function buildCall", "function copy")), 0)
            self.assertEqual(count(content.replace("method: 'orchestration.ask'", "method: 'orchestration.send'")), 1)
            self.assertEqual(count(content.replace("compatibilityCliCommand:", "title:")), 0)

    def test_migration_codes_require_the_exact_consumer(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "src/main/ssh/runtime-access/runtime-ssh-access.ts"
        code = "or" "cad_migration_dependent_state"
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, path)
            source.parent.mkdir(parents=True)
            source.write_text(
                "function sshAccessBlockerMessage(blocker) { switch (blocker.code) {\n"
                f"case '{code}':\ncase '{code}_unknown':\n"
                f"clipboard.writeText('{code}')\n}}}}\n"
                f"function other(blocker) {{ switch (blocker.code) {{\ncase '{code}':\n}}}}"
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=json.dumps([path]).encode()
            ))[path]
            self.assertEqual(result["2"], "migration-protocol")
            for line in ("3", "4", "7"):
                self.assertNotIn(result.get(line), REVIEWED)

    def test_type_reference_does_not_cover_clipboard_values(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        with tempfile.TemporaryDirectory() as root:
            typ = "Or" "caClipboard"
            Path(root, "copy.ts").write_text(
                f"type Copy = {typ}\n"
                f"clipboard.writeText({typ})\n"
                f"const copy: {typ} = 'Or" "ca'\n"
                f"clipboard.writeText(`copy ${{{typ}}}`)\n"
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=b'["copy.ts"]'
            ))["copy.ts"]
            self.assertEqual(result["1"], "type-reference")
            for line in ("2", "3", "4"):
                self.assertNotEqual(result.get(line), "type-reference")

    def test_shell_declaration_requires_its_owner_and_entire_statement(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "src/main/pty/shell-startup/bash-prompt-command-composition.ts"
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, path)
            source.parent.mkdir(parents=True)
            source.write_text(
                "export const BASH_PROMPT_COMMAND_COMPOSITION_BLOCK = `\n"
                "local __or" "ca_value\n"
                "local __or" "ca_value; echo Or" "ca\n"
                "echo __or" "ca_value\n"
                "`\nclipboard.writeText(`\nlocal __or" "ca_value\n`)\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=json.dumps([path]).encode()
            ))[path]
            self.assertEqual(result["2"], "shell-local")
            for number in ("3", "4", "7"):
                self.assertNotIn(number, result)

    def test_only_numeric_upstream_evidence_in_motivating_links(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "config/reliability-gates.jsonc"
        url = "https://github.com/stablyai/or" "ca/issues/12"
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, path)
            source.parent.mkdir()
            source.write_text(json.dumps({"gates": [{
                "motivatingLinks": [url, url + "?copy=1", url.upper()],
                "commands": [url],
            }]}, indent=2), encoding="utf8")
            result = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=json.dumps([path]).encode()
            ))[path]
            self.assertEqual(result, {"5": "upstream-evidence"})

    def test_css_output_is_not_a_selector(self):
        for line in [b".or" b"ca-menu {", b"color: var(--or" b"ca-primary);"]:
            self.assertEqual(category("app.css", line), "css-identifier")
        for line in [b'content: "Or' b'ca";', b'.or' b'ca-x { content: "Or' b'ca"; }',
                     b"background: url(or" b"ca.svg);", b".oR" b"Ca-icon {"]:
            self.assertNotIn(category("app.css", line), REVIEWED)

    def test_rendered_copy_requires_real_binding_and_complete_conversion(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "src/main/example.ts"
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, path)
            source.parent.mkdir(parents=True)
            source.write_text(
                "import {applyApimesBrand as render} from '../shared/branding/apimes-brand'\n"
                "clipboard.writeText(render('Use or" "ca type or or" "ca fill instead.'))\n"
                "function f(render) { clipboard.writeText(render('Or" "ca')) }\n"
                "clipboard.writeText(render('@or" "ca-bots'))\n"
                "clipboard.writeText('Or" "ca')\n"
                "render('oR" "Ca')\n"
                "render('Or" "ca', false)\n"
                "render('https://or" "ca.dev')\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=json.dumps([path]).encode()
            ))[path]
            self.assertEqual(result, {"2": "rendered-brand", "assembled": [], "inherited": []})

    def test_translation_binding_and_shadowed_copy(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "src/renderer/src/view.ts"
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, path)
            source.parent.mkdir(parents=True)
            source.write_text(
                "import {useTranslate} from '@/i18n/use-translate'\n"
                "const t = useTranslate()\n"
                "t('key', 'Open Or" "ca')\n"
                "function f(t) { clipboard.writeText(t('key', 'Open Or" "ca')) }\n"
                "t('key', 'Open Or" "ca', {postProcess:false})\n"
                "t('key', '@or" "ca-bots')\n"
                "t('auto.components.sidebar.Or" "caYamlTrustDialog.vmRecipe', 'VM recipe')\n"
                "t('auto.components.sidebar.Or" "caYamlTrustDialog.vmRecipe', 'Mismatched')\n"
                "clipboard.writeText('auto.components.sidebar.Or" "caYamlTrustDialog.vmRecipe')\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=json.dumps([path]).encode()
            ))[path]
            self.assertEqual(result["3"], "translated-fallback")
            self.assertEqual(result["7"], "translated-fallback")
            for number in ("4", "5", "6", "8", "9"):
                self.assertNotIn(number, result)

    def test_released_reader_ids_do_not_cover_copy(self):
        value = b'"or' b'ca:1800000000000-00000000000000000000000000000002"'
        field = b'"id": ' + value
        self.assertEqual(category(READER_RECORD, field), "reader-fixture")
        for line in (b'"title": ' + value, field + b', "copy": "Or' b'ca"', field.upper()):
            self.assertNotIn(category(READER_RECORD, line), REVIEWED)
        self.assertNotIn(category("other.json", field), REVIEWED)

    def test_protocol_registry_excludes_non_methods(self):
        path = "src/main/runtime/rpc/callers/teammate-method-classes.json"
        method = b'"or' b'caAccount.status",'
        self.assertEqual(category(path, method), "internal-protocol")
        for entry in (method.upper(), b'"copy": ' + method, method.replace(b"status", b"new")):
            self.assertNotIn(category(path, entry), REVIEWED)
        self.assertNotIn(category("new.json", method), REVIEWED)

    def test_word_boundaries_require_identifiers(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, "view.ts")
            source.write_text(
                "const err" "orCategory = 1\n"
                "waitF" "orCard()\n"
                "copy('Or" "Ca')\n"
                "copy(oR" "CaName)\n"
                "const err" "orCategory = 'Or" "ca'\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], input=json.dumps([str(source)]).encode()
            ))[str(source)]
            self.assertEqual(result["1"], "word-boundary")
            self.assertEqual(result["2"], "word-boundary")
            for line in ("3", "4", "5"):
                self.assertNotIn(line, result)

    def test_test_titles_do_not_cover_callbacks_or_shadowed_functions(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        with tempfile.TemporaryDirectory() as root:
            path = Path(root, "scope.test.ts")
            path.write_text(
                "import {it} from 'vitest'\n"
                "it('loads Or" "ca data', () => {})\n"
                "it('loads Or" "ca data', () => { copy('Or" "ca') })\n"
                "function f(it) { it('Or" "ca', () => {}) }\n"
                "it('@or" "ca-bots', () => {})\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], input=json.dumps([str(path)]).encode()
            ))[str(path)]
            self.assertEqual(result["2"], "test-description")
            for number in ("3", "4", "5"):
                self.assertNotIn(number, result)

    def test_machine_names_verify_imports_and_results(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "src/main/clipboard.ts"
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, path)
            source.parent.mkdir(parents=True)
            source.write_text(
                "import {cliCommandName} from '../shared/branding/apimes-machine-names'\n"
                "import {or" "caFileName} from './fake'\n"
                "writeText(cliCommandName('or" "ca'))\n"
                "writeText(cliCommandName('or" "ca-dev'))\n"
                "function f(cliCommandName) { copy(cliCommandName('or" "ca')) }\n"
                "writeText(or" "caFileName('or" "ca-log'))\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=json.dumps([path]).encode()
            ))[path]
            self.assertEqual(result["3"], "machine-name")
            for number in ("4", "5", "6"):
                self.assertNotIn(number, result)

    def test_ratchet_references_must_resolve_to_tracked_source(self):
        path = "config/main-blocking-helper-baseline.txt"
        source = b"src/main/or" b"ca-runtime.ts"
        line = b"12 " + source
        self.assertTrue(tracked_reference(path, line, {source}))
        self.assertFalse(tracked_reference(path, line, set()))
        self.assertFalse(tracked_reference(path, line + b" extra", {source}))
        self.assertFalse(tracked_reference("copy.md", line, {source}))

    def test_internal_context(self):
        for line, expected in [
            (b"import { run } from '@or" b"ca/process-host'", "module-reference"),
            (b"runtime: Or" b"caRuntimeService,", "identifier"),
            (b"or" b"ca_session_id: string", "protocol-field"),
        ]:
            self.assertEqual(category("src/main/app.ts", line), expected)
            self.assertIn(expected, REVIEWED)

    def test_output_overrides_internal_context(self):
        for line in [
            b"console.log('oR" b"Ca')",
            b"const Or" b"caName = 'Or" b"ca'",
            b"component.copy(or" b"caName)",
            b"<Button copy={or" b"caName} />",
            b"writeClipboardText(or" b"caName)",
            b"clipboard.writeText(or" b"caName)",
            b"const url = 'or" b"ca://open'",
            b"run('or" b"ca --help')",
            b"return `Or" b"ca ${name}`",
            b"// @Or" b"Ca-BoTs",
            b"import './oR" b"Ca-helper'",
        ]:
            self.assertNotIn(category("src/app.ts", line), REVIEWED, line)
        self.assertNotIn(category("src/app.ts", b"// Or" b"ca", literal=True), REVIEWED)

    def test_catalog_rendering_rejects_mixed_and_interpolated_values(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        path = "mobile/src/i18n/locales/en.json"
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, path)
            source.parent.mkdir(parents=True)
            source.write_text(json.dumps({
                "usage": "or" "ca serve",
                "dynamic": "or" "ca serve {{host}}",
                "mixed": "oR" "Ca serve",
                "mention": "@or" "ca-bots",
                "unknown": "or" "ca.example"
            }, indent=2), encoding="utf8")
            result = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=json.dumps([path]).encode()
            ))[path]
            self.assertEqual(result, {"2": "rendered-catalog"})

    def test_catalog_scope(self):
        path = "mobile/src/i18n/locales/en.json"
        line = b'"title": "Open Or' b'ca",'
        self.assertEqual(category(path, line), "catalog")
        self.assertNotIn(category("mobile/src/i18n/other/en.json", line), REVIEWED)
        for value in (b"oR" b"Ca", b"@or" b"ca-bots", b"or" b"ca.yaML"):
            self.assertNotIn(category(path, b'"title": "' + value + b'"'), REVIEWED)

    def test_local_function_docs_do_not_hide_generated_docs_or_output(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        with tempfile.TemporaryDirectory() as root:
            source = Path(root, "sample.ts")
            comment = "/** Internal Or" "ca bookkeeping. */"
            source.write_text(
                f"{comment}\nfunction local() {{}}\n"
                f"{comment}\nexport function publicApi() {{}}\n"
                f"const text = `\n{comment}\n`\n"
                f"{comment} function mixed() {{ clipboard.writeText('Or" "ca') }\n"
            )
            with source.open("a") as out:
                for index, span in enumerate(("value", "unknown", "Or" "ca", "or" "ca login", "value()")):
                    out.write(f"/** {comment[4:-3]} `{span}` */\nfunction fn{index}(value) {{}}\n")
            rows = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=b'["sample.ts"]'
            ))["sample.ts"]
            self.assertEqual(rows["1"], "source-comment")
            self.assertEqual(rows["9"], "source-comment")
            for line in ("11", "13", "15", "17"):
                self.assertNotIn(rows.get(line), REVIEWED)
            for line in ("3", "6", "8"):
                self.assertNotIn(rows.get(line), REVIEWED)

    def test_comment_requires_lexical_context(self):
        path = "src/main/app.ts"
        line = b"// Or" b"ca runtime"
        data = line + b"\nconst body = `\n" + line + b"\n`"
        kinds = internal_lines(path, data)
        self.assertIn(category(path, line, internal=kinds.get(1)), REVIEWED)
        self.assertNotIn(category(path, line, internal=kinds.get(3)), REVIEWED)

    def test_sync_blocks_restored_casks_even_when_empty(self):
        script = Path(__file__).resolve().with_name("audit_brand.py")
        with tempfile.TemporaryDirectory() as root:
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)
            directory = Path(root, "Casks")
            directory.mkdir()
            for suffix in (".rb", "@rc.rb"):
                path = directory / ("Or" "Ca" + suffix)
                path.touch()
                subprocess.run(["git", "add", "Casks"], cwd=root, check=True)
                result = subprocess.run(["python3", "-B", str(script)], cwd=root,
                                        capture_output=True, text=True)
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertIn(f"Casks/{path.name}:0 [upstream-cask]", result.stdout)
                path.unlink()

    def test_daemon_segment_does_not_approve_other_hits(self):
        root = "src/main/wsl/or" "cad/"
        self.assertEqual(path_category(root + "bridge.ts"), "source-path")
        for suffix in ("Or" "ca.ts", "oR" "Ca.ts", "image.png", "@or" "ca-bots.ts"):
            self.assertNotIn(path_category(root + suffix), REVIEWED)
        self.assertNotIn(category(root + "bridge.ts", b"copy('Or" b"ca')"), REVIEWED)
        source = (root + "bridge.ts").encode()
        ratchet = "config/main-sync-fs-baseline.txt"
        self.assertTrue(tracked_reference(ratchet, b"2 " + source + b" # read", {source}))
        self.assertFalse(tracked_reference(ratchet, b"2 " + source + b" # Or" b"ca", {source}))

    def test_paths(self):
        self.assertEqual(path_category("src/shared/or" "ca-runtime.ts"), "source-path")
        for path in ("src/oR" "Ca-runtime.ts", "resources/or" "ca.png", "src/@or" "ca-bots.ts"):
            self.assertNotIn(path_category(path), REVIEWED)

    def test_assembled_copy_and_translation(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        with tempfile.TemporaryDirectory() as root:
            path = Path(root, "copy.ts")
            path.write_text(
                "const start = 'oR'\n"
                "navigator.clipboard.writeText(start + 'Ca')\n"
                "translate('help', `@${start}ca-bots`)\n"
                "copy(['Or', 'ca'].join(''))\n"
                "copy('APIMes forecast')\n"
                "writeClipboardText('oR'.concat('Ca'))\n"
                "translate('key', ('or' as const) + 'ca')\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], input=json.dumps([str(path)]).encode()
            ))
            self.assertEqual(result[str(path)]["assembled"], [2, 3, 4, 6, 7])

    def test_identifier_does_not_mask_split_copy(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        with tempfile.TemporaryDirectory() as root:
            path = Path(root, "copy.test.ts")
            path.write_text(
                "const or" "caPart = 'oR'\n"
                "clipboard.writeText(`@${or" "caPart}Ca-bots`)\n"
                "translate('key', 'or' + /* Or" "ca */ 'ca')\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], input=json.dumps([str(path)]).encode()
            ))
            self.assertEqual(result[str(path)]["assembled"], [2, 3])

    def test_fixture_ids_do_not_exempt_copy(self):
        path = "src/renderer/src/components/sidebar/__goldens__/sidebar-list/group-by-none.txt"
        row = b"ITEM key=or" b"ca::/w/feat-a"
        self.assertIn(category(path, row), REVIEWED)
        self.assertNotIn(category(path, row + b' label="Or' b'ca"'), REVIEWED)

        repo = b"or" b"ca"
        header = (b'HEADER key=project:p-' + repo + b' label="' + repo +
                  b'" count=2 tone="text-foreground" icon=FolderTree repo=' + repo +
                  b'-ssh projectGroupDepth=0 hostCounts={local:1 ssh:gpu-vm:1}')
        self.assertEqual(category(path, header), "sidebar-fixture-id")
        for changed in (header.replace(b"project:p-", b"other:"), header + b" copy " + repo,
                        header.replace(b'-ssh ', b'-other '), header.replace(b'" count', b' CLI" count')):
            self.assertNotIn(category(path, changed), REVIEWED)

    def test_fixture_and_copy_on_same_line(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        with tempfile.TemporaryDirectory() as root:
            path = Path(root, "mixed.test.ts")
            fixture = "const dir = mkdtempSync(join(tmpdir(), 'or" "ca-run-'))"
            path.write_text(
                fixture + "; copy('Or" "ca')\n"
                "const alias = 'Or" "ca'\n"
                "clipboard.writeText(`Open ${alias}`)\n"
                "vi.mock('../or" "ca-runtime')\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], input=json.dumps([str(path)]).encode()
            ))[str(path)]
            self.assertNotIn("1", result)
            self.assertEqual(result["inherited"], [3])
            self.assertEqual(result["4"], "module-specifier")

    def test_cli_usage_requires_matching_command_and_clean_arguments(self):
        script = Path(__file__).resolve().with_name("brand_source.mjs")
        with tempfile.TemporaryDirectory() as root:
            path = Path("src/cli/specs/sample.ts")
            target = Path(root, path)
            target.parent.mkdir(parents=True)
            target.write_text(
                "export const specs = [\n"
                "{path:['status'], usage:'or" "ca status --json'},\n"
                "{path:['status'], usage:'or" "ca other'},\n"
                "{path:['status'], usage:'or" "ca status @or" "ca-bots'},\n"
                "{path:['status'], copy:'or" "ca status'}]\n",
                encoding="utf8",
            )
            result = json.loads(subprocess.check_output(
                ["node", str(script)], cwd=root, input=json.dumps([path.as_posix()]).encode()
            ))[path.as_posix()]
            self.assertEqual(result["2"], "cli-usage")
            for number in ("3", "4", "5"):
                self.assertNotIn(number, result)

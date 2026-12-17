import unittest

from brand_internal import internal_lines
from audit_brand import REVIEWED, category, path_category


class BrandAuditTest(unittest.TestCase):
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
            b"clipboard.writeText(or" b"caName)",
            b"const url = 'or" b"ca://open'",
            b"run('or" b"ca --help')",
            b"return `Or" b"ca ${name}`",
            b"// @Or" b"Ca-BoTs",
            b"import './oR" b"Ca-helper'",
        ]:
            self.assertNotIn(category("src/app.ts", line), REVIEWED, line)
        self.assertNotIn(category("src/app.ts", b"// Or" b"ca", literal=True), REVIEWED)

    def test_catalog_scope(self):
        path = "mobile/src/i18n/locales/en.json"
        line = b'"title": "Open Or' b'ca",'
        self.assertEqual(category(path, line), "catalog")
        self.assertNotIn(category("mobile/src/i18n/other/en.json", line), REVIEWED)
        for value in (b"oR" b"Ca", b"@or" b"ca-bots", b"or" b"ca.yaML"):
            self.assertNotIn(category(path, b'"title": "' + value + b'"'), REVIEWED)

    def test_comment_requires_lexical_context(self):
        path = "src/main/app.ts"
        line = b"// Or" b"ca runtime"
        data = line + b"\nconst body = `\n" + line + b"\n`"
        kinds = internal_lines(path, data)
        self.assertIn(category(path, line, internal=kinds.get(1)), REVIEWED)
        self.assertNotIn(category(path, line, internal=kinds.get(3)), REVIEWED)

    def test_paths(self):
        self.assertEqual(path_category("src/shared/or" "ca-runtime.ts"), "source-path")
        for path in ("src/oR" "Ca-runtime.ts", "resources/or" "ca.png", "src/@or" "ca-bots.ts"):
            self.assertNotIn(path_category(path), REVIEWED)

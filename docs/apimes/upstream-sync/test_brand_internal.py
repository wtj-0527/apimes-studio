import unittest

from brand_internal import internal_lines


class InternalLinesTest(unittest.TestCase):
    def test_fixture_requires_test_file_and_complete_statement(self):
        data = (
            b"const root = mkdtempSync(join(tmpdir(), 'or" b"ca-work-'))\n"
            b"const dir = await tempRoot('or" b"ca-installs-')\n"
            b"from: 'or" b"ca_session_id:agent-1',\n"
            b"itemId: 'or" b"ca:send:r1',\n"
            b"cliCommand: 'or" b"ca',\n"
            b"expect(label).toBe('Or" b"ca')\n"
            b"const root = mkdtempSync(join(tmpdir(), 'or" b"ca-work-')); copy(root)"
        )
        self.assertEqual(internal_lines("a.test.ts", data), {
            1: "test-fixture", 2: "test-fixture", 3: "test-fixture", 4: "test-fixture"
        })
        self.assertEqual(internal_lines("tests/a.ts", data), {})

    def test_modules_and_protocol(self):
        data = (
            b"import x from '@or" b"ca/process-host'\n"
            b"const x = await import('../or" b"ca-runtime')\n"
            b"vi.mock('./or" b"ca-app', () => ({\n"
            b"const SLOT = Symbol.for('or" b"ca.host.secretStore')\n"
            b"creator_or" b"ca_session_id?: string\n"
            b"provider: 'or" b"ca',\n"
            b"throw new Error('or" b"cad_instance_lock_held')\n"
            b"clipboard.writeText('./or" b"ca-app')\n"
            b"import './oR" b"Ca-app'\n"
            b"import './or" b"ca-app'; alert('Or" b"ca')"
        )
        self.assertEqual(internal_lines("runtime.spec.ts", data), {
            1: "module-specifier", 2: "module-specifier", 3: "module-specifier",
            4: "internal-protocol", 5: "internal-protocol"
        })

    def test_comments_cannot_hide_code_or_mentions(self):
        data = (
            b"const delimiter = '/*'\n"
            b"// Or" b"ca\n"
            b"/*\n * Or" b"ca\n"
            b" */ console.log('Or" b"ca')\n"
            b"// @oR" b"Ca-bots\n"
            b"/* Or" b"ca */ label = 'Or" b"ca'\n"
            b"// text\xe2\x80\xa8alert('Or" b"ca')"
        )
        self.assertEqual(internal_lines("a.ts", data), {2: "source-comment", 4: "source-comment"})

    def test_ambiguous_context(self):
        for prefix in (b"const x = `${fn(`nested`)}\n", b"return <div>\n",
                       b"const x = 'continued\\\n", b"const pattern = /['/]/\n"):
            data = prefix + b"// Or" b"ca\nimport './or" b"ca-app'"
            self.assertEqual(internal_lines("a.test.tsx", data), {}, prefix)

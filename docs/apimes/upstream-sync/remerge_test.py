"""python3 docs/apimes/upstream-sync/remerge_test.py: cases where a merge once dropped our change without a word."""
import os, subprocess, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import remerge

def merge(ours, base, upstream):
    log = []
    return remerge.merge_text('a.ts', ours, base, upstream, log), log

class Remerge(unittest.TestCase):
    def test_brackets_we_added_are_kept_or_reported(self):
        text, log = merge('const total = (a + b) * c\n', 'const total = a + b * c\n', 'const total = a + b * d\n')
        self.assertTrue('<<<<<<< ours' in text or (text == 'const total = (a + b) * d\n' and log), text)

    def test_a_space_we_added_in_a_string_is_kept_or_reported(self):
        text, _ = merge("const total = 'A B'\n", "const total = 'AB'\n", "const total = 'ABC'\n")
        self.assertIn('<<<<<<< ours', text)
        self.assertIn("'A B'", text)

    def test_upstream_brackets_are_not_dropped(self):
        text, _ = merge('const total = a + b * d\n', 'const total = a + b * c\n', 'const total = (a + b) * c\n')
        self.assertTrue('<<<<<<< ours' in text or text == 'const total = (a + b) * d\n', text)

    def test_different_import_attributes_are_a_conflict(self):
        text, _ = merge("import a from './a.json' with { type: 'json' }\n", "import a from './a.json'\n", "import a from './a.json' with { type: 'text' }\n")
        self.assertIn('<<<<<<< ours', text)

    def test_a_failed_git_command_stops_the_run(self):
        with self.assertRaises(RuntimeError): remerge.git('show', 'no-such-revision:a')

    def test_a_conflicted_path_outside_ascii_is_read(self):
        here = os.getcwd()
        with tempfile.TemporaryDirectory() as d:
            os.chdir(d)
            try:
                def sh(*a, ok=True): subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', *a], check=ok, capture_output=True)
                def commit(text):
                    with open('说明 1.txt', 'w') as h: h.write(text)
                    sh('add', '.'); sh('commit', '-qm', 'x')
                sh('init', '-qb', 'main'); commit('a\n'); sh('branch', 'up'); commit('b\n')
                sh('checkout', '-q', 'up'); commit('c\n'); sh('checkout', '-q', 'main'); sh('merge', 'up', ok=False)
                self.assertEqual(remerge.paths(remerge.git('diff', '--name-only', '--diff-filter=U', '-z')), ['说明 1.txt'])
                self.assertEqual(remerge.present(':3:'), {'说明 1.txt'})
                self.assertEqual(remerge.show(':3:', '说明 1.txt', remerge.present(':3:')), b'c\n')
            finally: os.chdir(here)

if __name__ == '__main__': unittest.main()

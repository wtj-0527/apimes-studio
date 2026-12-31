"""Re-merge every conflicted file as merge(ours, R(base), R(upstream)), R = apimes_rename.
Clean results are staged; upstream deletions of files we only renamed are removed. Import statements merge by
binding, locale catalogs by key, and a hunk both sides changed is retried word by word.
Writes to $SYNC_DIR (default /tmp/apimes-sync): conflict.txt (path, hunks left), special.txt (binary and
delete/modify cases), words.txt (hunks settled word by word: read them, the result was not seen by either side).
Run from the repo root during `git merge --no-commit <upstream>`. With a list file as argument only those
paths are done again, and conflicts are written under $SYNC_DIR/files instead of the tree."""
import json, os, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from apimes_rename import rename
import import_merge
OUT = os.environ.get('SYNC_DIR', '/tmp/apimes-sync')
HUNK = re.compile(r'<<<<<<< ours\n(.*?)\|\|\|\|\|\|\| base\n(.*?)=======\n(.*?)>>>>>>> upstream\n', re.S)
CODE = re.compile(r'\.(?:[cm]?[jt]sx?)$')
LOCALE = re.compile(r'(?:^|/)(?:i18n/locales|locales)/[\w-]+\.json$')

def git(*args):
    p = subprocess.run(['git', *args], capture_output=True)
    if p.returncode: raise RuntimeError(f"git {' '.join(args[:3])}: {p.stderr.decode('utf-8', 'replace').strip()}")
    return p.stdout

def paths(raw): return [p.decode('utf-8', 'surrogateescape') for p in raw.split(b'\0') if p]

def present(rev):
    """Every path at a commit (`abc:`) or merge stage (`:1:`), so a failed read is never taken for a missing file."""
    if rev.startswith(':'):
        rows = (row.split('\t', 1) for row in paths(git('ls-files', '-u', '-z')))
        return {f for meta, f in rows if meta.split()[2] == rev[1]}
    return set(paths(git('ls-tree', '-r', '-z', '--name-only', rev[:-1])))

def show(rev, f, there): return git('show', f'{rev}{f}') if f in there else None

def merge_file(o, b, t):
    with tempfile.TemporaryDirectory() as d:
        names = [os.path.join(d, n) for n in 'obt']
        for p, s in zip(names, (o, b, t)):
            with open(p, 'w', encoding='utf-8', errors='surrogateescape', newline='') as h: h.write(s)
        r = subprocess.run(['git', 'merge-file', '-p', '--diff3', '-L', 'ours', '-L', 'base', '-L', 'upstream', *names], capture_output=True)
    # 0-127 is the number of conflicts; above that git failed and its output is not a merge.
    if not 0 <= r.returncode <= 127: raise RuntimeError(f"git merge-file: {r.stderr.decode('utf-8', 'replace').strip()}")
    return r.stdout.decode('utf-8', 'surrogateescape')

def words(s): return ''.join(w.replace('\\', '\\\\').replace('\n', '\\n') + '\n' for w in re.findall(r'\w+|[^\S\n]+|\n|[^\w\s]', s))
def unwords(s): return re.sub(r'\\(.)', lambda m: '\n' if m[1] == 'n' else m[1], s.replace('\n', ''))

def settle(m, f, log):
    o, b, t = m.groups()
    if b.strip():
        merged = merge_file(words(o), words(b), words(t))
        if '<<<<<<< ours\n' not in merged:
            text = unwords(merged)
            log.append(f'### {f}\n--- ours\n{o}--- base\n{b}--- upstream\n{t}--- result\n{text}\n')
            return text
    return m[0]

def flat(d, p=()):
    out = {}
    for k, v in d.items():
        if isinstance(v, dict) and v: out.update(flat(v, p + (k,)))
        else: out[p + (k,)] = v
    return out

def merge_locale(o, b, t):
    """Upstream's order with ours added; a value changed on both sides stays ours and is reported."""
    fo, fb, ft = (flat(json.loads(s)) if s else {} for s in (o, b, t))
    out, clash = {}, []
    for k in list(ft) + [k for k in fo if k not in ft]:
        vo, vb, vt = fo.get(k), fb.get(k), ft.get(k)
        if vo == vt or vt == vb: v = vo
        elif vo == vb: v = vt
        else: clash.append(('.'.join(k), vb, vo, vt)); v = vo if vo is not None else vt
        if v is not None: out[k] = v
    tree = {}
    for k, v in out.items():
        node = tree
        for part in k[:-1]: node = node.setdefault(part, {})
        node[k[-1]] = v
    return json.dumps(tree, ensure_ascii=False, indent=2) + '\n', clash

def merge_text(f, o, b, t, log):
    if LOCALE.search(f):
        text, clash = merge_locale(o, b, t)
        log += [f'### {f} {c}\n' for c in clash]
        return text
    head = None
    if CODE.search(f) and b:
        try:
            (so, io), (sb, ib), (st, it) = (import_merge.split(s, f) for s in (o, b, t))
            binds, bad = import_merge.three(ib, io, it)
            if not bad: head, (o, b, t) = import_merge.emit(binds), (so, sb, st)
        except ValueError: pass
    merged = HUNK.sub(lambda m: settle(m, f, log), merge_file(o, b, t))
    if head is not None:
        if merged.count(import_merge.MARK) != 1: raise RuntimeError(f'{f}: lost the import mark')
        merged = merged.replace(import_merge.MARK, head)
    return merged

def one(f, revs, there):
    raw = [show(r, f, there[r]) for r in revs]
    if any(x and b'\0' in x for x in raw): return f, 'binary', None, []
    b, o, t = (x.decode('utf-8', 'surrogateescape') if x is not None else None for x in raw)
    if o is None and t is None: return f, 'both-deleted', None, []
    if t is None: return f, 'drop' if rename(b) == o else 'upstream-deleted-we-changed', None, []
    if o is None: return f, 'we-deleted-upstream-changed' if b is not None else 'added', rename(t), []
    log = []
    return f, 'merged', merge_text(f, o, rename(b) if b else '', rename(t), log), log

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    again = open(sys.argv[1]).read().split('\n') if len(sys.argv) > 1 else None
    if again is None:
        files = paths(git('diff', '--name-only', '--diff-filter=U', '-z'))
        revs = (':1:', ':2:', ':3:')
    else:
        # After the merge commit: MERGE=<commit> names it, its parents are ours and upstream.
        merge = os.environ['MERGE']
        ours, up = (git('rev-parse', f'{merge}^{n}').decode().strip() for n in (1, 2))
        base = git('merge-base', ours, up).decode().strip()
        files, revs = again, (f'{base}:', f'{ours}:', f'{up}:')
    conflict, special, logs, clean = [], [], [], []
    there = {r: present(r) for r in revs}
    with ThreadPoolExecutor(2) as pool:
        for f, kind, text, log in pool.map(lambda f: one(f, revs, there), [f for f in files if f]):
            logs += log
            if kind in ('merged', 'added'):
                hunks = text.count('<<<<<<< ours\n')
                target = f if again is None else os.path.join(OUT, 'files', f)
                os.makedirs(os.path.dirname(target) or '.', exist_ok=True)
                with open(target, 'w', encoding='utf-8', errors='surrogateescape', newline='') as h: h.write(text)
                (conflict.append((f, hunks)) if hunks else clean.append(f))
            elif kind == 'drop': clean.append(f); again or git('rm', '-q', '--', f)
            else: special.append((f, kind))
    if again is None:
        for i in range(0, len(clean), 200): git('add', '--', *[f for f in clean[i:i + 200] if os.path.exists(f)])
    for name, rows in (('conflict.txt', [f'{f}\t{n}' for f, n in conflict]), ('special.txt', [f'{f}\t{k}' for f, k in special]), ('words.txt', logs)):
        with open(os.path.join(OUT, name), 'w', encoding='utf-8', errors='surrogateescape') as h: h.write('\n'.join(rows))
    print('clean', len(clean), 'conflict', len(conflict), 'hunks', sum(n for _, n in conflict), 'special', len(special), 'word-settled', len(logs))

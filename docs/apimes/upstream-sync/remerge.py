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

def show(rev, f):
    p = subprocess.run(['git', 'show', f'{rev}{f}'], capture_output=True)
    return p.stdout if p.returncode == 0 else None

def merge_file(o, b, t):
    with tempfile.TemporaryDirectory() as d:
        paths = [os.path.join(d, n) for n in 'obt']
        for p, s in zip(paths, (o, b, t)):
            with open(p, 'w', encoding='utf-8', errors='surrogateescape', newline='') as h: h.write(s)
        r = subprocess.run(['git', 'merge-file', '-p', '--diff3', '-L', 'ours', '-L', 'base', '-L', 'upstream', *paths], capture_output=True)
    return r.stdout.decode('utf-8', 'surrogateescape')

def words(s): return ''.join(w.replace('\\', '\\\\').replace('\n', '\\n') + '\n' for w in re.findall(r'\w+|[^\S\n]+|\n|[^\w\s]', s))
def unwords(s): return re.sub(r'\\(.)', lambda m: '\n' if m[1] == 'n' else m[1], s.replace('\n', ''))
def plain(s): return re.sub(r'[\s,;()]', '', s)

def settle(m, f, log):
    o, b, t = m.groups()
    if plain(o) == plain(b): return t
    if plain(t) == plain(b) or plain(t) == plain(o): return o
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

def one(f, revs):
    raw = [show(r, f) for r in revs]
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
        files = subprocess.run(['git', 'diff', '--name-only', '--diff-filter=U'], capture_output=True, text=True).stdout.split('\n')
        revs = (':1:', ':2:', ':3:')
    else:
        # After the merge commit: MERGE=<commit> names it, its parents are ours and upstream.
        merge = os.environ['MERGE']
        ours, up = (subprocess.run(['git', 'rev-parse', f'{merge}^{n}'], capture_output=True, text=True).stdout.strip() for n in (1, 2))
        base = subprocess.run(['git', 'merge-base', ours, up], capture_output=True, text=True).stdout.strip()
        files, revs = again, (f'{base}:', f'{ours}:', f'{up}:')
    conflict, special, logs, clean = [], [], [], []
    with ThreadPoolExecutor(6) as pool:
        for f, kind, text, log in pool.map(lambda f: one(f, revs), [f for f in files if f]):
            logs += log
            if kind in ('merged', 'added'):
                hunks = text.count('<<<<<<< ours\n')
                target = f if again is None else os.path.join(OUT, 'files', f)
                os.makedirs(os.path.dirname(target) or '.', exist_ok=True)
                with open(target, 'w', encoding='utf-8', errors='surrogateescape', newline='') as h: h.write(text)
                (conflict.append((f, hunks)) if hunks else clean.append(f))
            elif kind == 'drop': clean.append(f); again or subprocess.run(['git', 'rm', '-q', '--', f])
            else: special.append((f, kind))
    if again is None:
        for i in range(0, len(clean), 200): subprocess.run(['git', 'add', '--', *[f for f in clean[i:i + 200] if os.path.exists(f)]])
    for name, rows in (('conflict.txt', [f'{f}\t{n}' for f, n in conflict]), ('special.txt', [f'{f}\t{k}' for f, k in special]), ('words.txt', logs)):
        with open(os.path.join(OUT, name), 'w', encoding='utf-8', errors='surrogateescape') as h: h.write('\n'.join(rows))
    print('clean', len(clean), 'conflict', len(conflict), 'hunks', sum(n for _, n in conflict), 'special', len(special), 'word-settled', len(logs))

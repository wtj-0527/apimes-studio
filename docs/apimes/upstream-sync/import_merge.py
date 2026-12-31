"""Three-way merge of a TS/JS file's import statements by binding, so a changed import path on one side and
a changed binding list on the other do not conflict. `split` lifts the imports out and `merge` writes them back."""
import os, re
IMPORT = re.compile(
    r'^import\s+(?:(?P<clause>[^\'"();]*?)\s+from\s+)?(?P<q>[\'"])(?P<mod>[^\'"\n]+)(?P=q)'
    r'(?P<attrs>\s+with\s+\{[^}]*\})?;?[ \t]*(?://[^\n]*)?\n', re.M)
MARK = '//@@imports@@\n'

def canon(mod, path):
    mod = re.sub(r'\.(?:tsx?|m?js)$', '', mod) if mod.startswith(('.', '#', '@/')) else mod
    if mod.startswith('#shared/'): return 'src/shared/' + mod[8:]
    if mod.startswith('@/'): return 'src/renderer/src/' + mod[2:]
    if mod.startswith('.'): return os.path.normpath(os.path.join(os.path.dirname(path), mod))
    return mod

def parse(m):
    """(bindings, typeOnly) where a binding is (kind, imported, local, isType)."""
    clause = m['clause']
    if clause is None: return None
    clause = re.sub(r'//[^\n]*|/\*.*?\*/', '', clause, flags=re.S).strip()
    type_only = bool(re.match(r'type\s+(?![,\s]*from\b)', clause)) and not re.match(r'type\s*,', clause)
    if type_only: clause = clause[4:].strip()
    out = []
    named = re.search(r'\{(.*)\}', clause, re.S)
    head = clause[:named.start()] if named else clause
    for part in [p.strip() for p in head.split(',') if p.strip()]:
        if part.startswith('*'): out.append(('ns', '*', part.split()[-1], type_only))
        else: out.append(('default', 'default', part, type_only))
    if named:
        for part in [p.strip() for p in named[1].split(',') if p.strip()]:
            t = type_only
            if re.match(r'type\s+\w', part) and not re.match(r'type\s+as\b', part): t, part = True, part[4:].strip()
            names = re.split(r'\s+as\s+', part)
            out.append(('named', names[0], names[-1], t))
    return out

def split(text, path):
    """(body with MARK where the imports began, {local: (canon, kind, imported, isType, written module, attrs)})"""
    binds = {}
    first = None
    body, at = [], 0
    for m in IMPORT.finditer(text):
        # Only the leading import block: a later match may be source text inside a template string.
        if re.sub(r'//[^\n]*|/\*.*?\*/', '', text[at:m.start()], flags=re.S).strip(): break
        if '//' in m[0].replace('://', '') or '/*' in m[0]: raise ValueError('comment inside an import')
        if first is None: first = len(''.join(body)) + m.start() - at
        body.append(text[at:m.start()]); at = m.end()
        got = parse(m)
        if got is None: raise ValueError('side-effect import: order matters')
        for kind, imported, local, t in got:
            if local in binds: raise ValueError(f'{local} imported twice')
            binds[local] = (canon(m['mod'], path), kind, imported, t, m['mod'], (m['attrs'] or '').strip())
    body.append(text[at:]); body = ''.join(body)
    if first is None: first = 0
    return body[:first] + MARK + body[first:], binds

def three(b, o, t):
    """Merged map and the keys changed differently on both sides. Values compare without the written path."""
    key = lambda v: v and (v[0], v[1], v[2], v[5])
    out, bad = {}, []
    for k in list(t) + [k for k in o if k not in t]:
        vb, vo, vt = b.get(k), o.get(k), t.get(k)
        if key(vo) == key(vt):
            # Value import wins over type-only: unused `type` is an error the type check reports, the reverse is not.
            v = vt if vt is None or not vt[3] or vo[3] else vt[:3] + (False,) + vt[4:]
        elif key(vo) == key(vb): v = vt
        elif key(vt) == key(vb): v = vo
        else: bad.append((k, vo, vt)); v = vo or vt
        if v: out[k] = v
    return out, bad

def emit(binds):
    lines = []
    groups = {}
    for local, (c, kind, imported, t, mod, attrs) in binds.items():
        # A namespace or default binding keeps its own statement; named ones share one per module.
        g = groups.setdefault((c, kind if kind != 'named' else 'named', local if kind != 'named' else '', attrs), {'mod': mod, 'items': []})
        if len(mod) and mod.startswith(('#', '@/')): g['mod'] = mod
        g['items'].append((kind, imported, local, t))
    for (c, kind, _, attrs), g in groups.items():
        tail = f" from '{g['mod']}'" + (f' {attrs}' if attrs else '') + '\n'
        if kind == 'ns': lines.append(('import type' if g['items'][0][3] else 'import') + f" * as {g['items'][0][2]}{tail}"); continue
        if kind == 'default': lines.append(('import type' if g['items'][0][3] else 'import') + f" {g['items'][0][2]}{tail}"); continue
        every = all(i[3] for i in g['items'])
        names = [('' if every or not t else 'type ') + (imported if imported == local else f'{imported} as {local}') for _, imported, local, t in g['items']]
        lines.append(f"import {'type ' if every else ''}{{ {', '.join(names)} }}{tail}")
    return ''.join(lines)

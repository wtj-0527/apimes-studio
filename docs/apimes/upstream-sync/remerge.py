"""Re-merge every conflicted file as merge-file(ours, R(base), R(upstream)), R = apimes_rename.
Clean results are staged; upstream deletions of files we only renamed are removed.
Writes the still-conflicted list to /tmp/sync-conflict.txt and odd cases to /tmp/sync-special.txt.
Run from the repo root during `git merge --no-commit upstream/main`."""
import subprocess, sys, os, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from apimes_rename import rename
def show(stage, f):
    p = subprocess.run(['git','show',f':{stage}:{f}'], capture_output=True)
    return p.stdout.decode('utf-8','surrogateescape') if p.returncode == 0 else None
files = subprocess.run(['git','diff','--name-only','--diff-filter=U'], capture_output=True, text=True).stdout.split()
clean, conflict, special = [], [], []
for f in files:
    b, o, t = show(1,f), show(2,f), show(3,f)
    rb = rename(b) if b is not None else None
    rt = rename(t) if t is not None else None
    if o is None and t is None:
        special.append((f,'both-deleted')); continue
    if t is None:  # upstream deleted
        if rb == o: subprocess.run(['git','rm','-q','--',f]); clean.append(f)
        else: special.append((f,'upstream-deleted-we-changed'))
        continue
    if o is None:  # we deleted
        special.append((f,'we-deleted-upstream-changed')); continue
    with tempfile.TemporaryDirectory() as d:
        po, pb, pt = (os.path.join(d,n) for n in ('o','b','t'))
        open(po,'w',encoding='utf-8',errors='surrogateescape').write(o)
        open(pb,'w',encoding='utf-8',errors='surrogateescape').write(rb if rb is not None else '')
        open(pt,'w',encoding='utf-8',errors='surrogateescape').write(rt)
        r = subprocess.run(['git','merge-file','-p','--diff3','-L','ours','-L','base','-L','upstream',po,pb,pt], capture_output=True)
        open(f,'wb').write(r.stdout)
        if r.returncode == 0:
            subprocess.run(['git','add','--',f]); clean.append(f)
        else:
            conflict.append((f, r.returncode))
print('clean',len(clean),'conflict',len(conflict),'special',len(special))
open('/tmp/sync-conflict.txt','w').write('\n'.join(f"{f}\t{n}" for f,n in conflict))
open('/tmp/sync-special.txt','w').write('\n'.join(f"{f}\t{k}" for f,k in special))

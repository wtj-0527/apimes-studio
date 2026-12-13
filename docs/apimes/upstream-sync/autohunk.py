"""Resolve diff3 hunks in /tmp/sync-conflict.txt files where one side only reformatted (whitespace,
commas, parens) relative to base: take the side that changed. Prints how many hunks remain."""
import re,sys
pat=re.compile(r'<<<<<<< ours\n(.*?)\|\|\|\|\|\|\| base\n(.*?)=======\n(.*?)>>>>>>> upstream\n',re.S)
def n(s): return re.sub(r'[\s,;()]','',s)
left=0
for l in open('/tmp/sync-conflict.txt'):
    f=l.split('\t')[0]
    s=open(f,encoding='utf-8',errors='surrogateescape').read()
    def rep(m):
        global left
        o,b,u=m.groups()
        if n(o)==n(b): return u
        if n(u)==n(b) or n(u)==n(o): return o
        left+=1
        return m.group(0)
    s2=pat.sub(rep,s)
    open(f,'w',encoding='utf-8',errors='surrogateescape').write(s2)
print('left',left)

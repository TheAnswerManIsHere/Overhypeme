"""run.py <faultmodule> <outdir> [names...]  - puts each fault in, runs its spec, records which tests failed and why."""
import sys,subprocess,json,os,time,importlib,re
S='/tmp/claude-0/s/986253443423/scratchpad'; W=S+'/wt/artifacts/overhype-me/'
sys.path.insert(0,S+'/f'); m=importlib.import_module(sys.argv[1]); out=S+'/'+sys.argv[2]; os.makedirs(out,exist_ok=True)
F=m.F; names=sys.argv[3:] or list(F)
def orig(p): return subprocess.run(['git','-C',W,'show','HEAD:artifacts/overhype-me/'+p],capture_output=True,text=True,check=True).stdout
def apply(n):
    fs={}
    for p,a,b in F[n]:
        t=fs.get(p) or orig(p)
        if callable(a): fs[p]=a(t); assert fs[p]!=t; continue
        if t.count(a)!=1: raise SystemExit(f'COUNT {n} {t.count(a)} {a[:70]!r}')
        fs[p]=t.replace(a,b)
    return fs
for n in names: apply(n)
if os.environ.get('CHECK'): print('all apply',len(names)); sys.exit()
env=dict(os.environ,E2E_CHROMIUM_PATH='/opt/pw-browsers/chromium',E2E_BASE_URL='http://localhost:5173')
def res(f):
    r=[]
    def s(x,p):
        for c in x.get('suites',[]): s(c,p+([c['title']] if not c['title'].endswith('.ts') else []))
        for q in x.get('specs',[]):
            t=q['tests'][0]['results'][-1]; r.append((' › '.join(p+[q['title']]),q['ok'],t['duration'],re.sub(r'\x1b\[[0-9;]*m','',(t.get('errors') or [{}])[0].get('message',''))))
    s(json.load(open(f)),[]); return r
if __name__=='__main__':
    for n in names:
        o=f'{out}/{n}.json'
        if os.path.exists(o): continue
        fs=apply(n); spec=m.SPEC; g=getattr(m,'GREP',{}).get(n)
        for p,t in fs.items(): open(W+p,'w').write(t)
        time.sleep(1.5); t0=time.time()
        try: subprocess.run(['node_modules/.bin/playwright','test',*spec.split(),*(['-g',g] if g else []),'--workers=4','--retries=0','--fully-parallel','--trace','off','--timeout='+os.environ.get('TT','45000'),'--reporter=json','--output=/tmp/l4pw'],cwd=W,env=dict(env,PLAYWRIGHT_JSON_OUTPUT_FILE=o),capture_output=True,timeout=1500)
        finally:
            for p in fs: open(W+p,'w').write(orig(p))
            time.sleep(1)
        r=res(o); bad=[x for x in r if not x[1]]
        with open(out+'/log.txt','a') as L:
            L.write(f'\n## {n}: {len(bad)} of {len(r)} noticed ({time.time()-t0:.0f}s)\n')
            for x in bad: L.write('  - '+x[0][:110]+'\n      '+' / '.join(x[3].split('\n')[:1])[:170]+'\n')

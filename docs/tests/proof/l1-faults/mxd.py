"""mxd.py <faults.py> <outdir> <workers> name... : each drawing-show fault, the tests its grep picks."""
import sys,subprocess,os,time,runpy,json
S='/tmp/claude-0/s/418817875839/scratchpad'; F=runpy.run_path(sys.argv[1])['F']; out=sys.argv[2]; wk=sys.argv[3]; names=sys.argv[4:] or list(F)
W=S+'/draw/'; B='artifacts/overhype-me/'; os.makedirs(out,exist_ok=True)
git=lambda *a: subprocess.run(['git','-C',W,*a],capture_output=True,text=True,check=True).stdout
for name in names:
    if os.path.exists(f'{out}/{name}.json'): continue
    eds,g=F[name]; fs={}
    for p,a,b in eds:
        fs.setdefault(p,git('show','HEAD:'+B+p)); assert fs[p].count(a)==1,(name,p,a[:50]); fs[p]=fs[p].replace(a,b)
    for p,s in fs.items(): open(W+B+p,'w').write(s)
    time.sleep(1.5)
    try:
        t=time.time()
        subprocess.run(['bash',S+'/pw.sh','draw',f'{out}/{name}.json',wk,'acceptance/drawingShow','-g',g],capture_output=True,timeout=1800)
        r={}
        def w(x):
            for c in x.get('suites',[]): w(c)
            for q in x.get('specs',[]): r[q['title']]=q['ok']
        w(json.load(open(f'{out}/{name}.json')))
        print(f"{name} ({time.time()-t:.0f}s)",*[('\n   NOTICED ' if not v else '\n   silent  ')+k[:120] for k,v in r.items()],flush=True)
    except Exception as e: print(name,'ERR',e,flush=True)
    finally:
        for p in fs: git('checkout','--',B+p)
        time.sleep(1)
print('done',flush=True)

"""mx.py <1|2> <faults.py> <outdir> <spec> name...  : each fault in spend<n>, its own server, the tests its grep picks."""
import sys,subprocess,os,time,runpy,json,signal,urllib.request
S='/tmp/claude-0/s/418817875839/scratchpad'; n=sys.argv[1]; F=runpy.run_path(sys.argv[2])['F']; out=sys.argv[3]; spec=sys.argv[4]; names=sys.argv[5:] or list(F)
W=f'{S}/spend{n}/'; api=8089+int(n); web=5179+int(n); os.makedirs(out,exist_ok=True)
git=lambda *a: subprocess.run(['git','-C',W,*a],capture_output=True,text=True,check=True).stdout
def down():
    """Stop our own server: whatever runs in this checkout's api-server folder."""
    home=f'{S}/spend{n}/artifacts/api-server'
    def mine():
        out=[]
        for p in os.listdir('/proc'):
            if p.isdigit():
                try:
                    if os.readlink(f'/proc/{p}/cwd')==home: out.append(int(p))
                except OSError: pass
        return out
    for sig in (signal.SIGTERM,signal.SIGKILL):
        for p in mine():
            try: os.kill(p,sig)
            except ProcessLookupError: pass
        for _ in range(24):
            if not mine(): return
            time.sleep(.25)
def up():
    down()
    subprocess.Popen(f'cd {W}artifacts/api-server && DATABASE_URL=postgres://overhype:overhype@localhost:5432/overhype_test exec pnpm exec tsx scripts/acceptance-run.ts --mode serve --variant fixture --port {api} --origin http://localhost:{web} --spend-controls {S}/ctl{n} > {S}/spend{n}.api.log 2>&1',shell=True,start_new_session=True)
    for _ in range(240):
        try: urllib.request.urlopen(f'http://localhost:{api}/api/config',timeout=1); return True
        except Exception: time.sleep(.5)
    return False
dirty=None
for name in names:
    if os.path.exists(f'{out}/{name}.json'): continue
    eds,g=F[name]; fs={}
    for p,a,b in eds:
        fs.setdefault(p,git('show','HEAD:'+p)); assert fs[p].count(a)==1,(name,p,a[:50]); fs[p]=fs[p].replace(a,b)
    for p,s in fs.items(): open(W+p,'w').write(s)
    server=any('overhype-me/' not in p for p in fs) or not fs
    try:
        ok=up() if server or dirty is not False else True
        if not ok: print(name,'SERVER DID NOT START',flush=True); continue
        t=time.time()
        cmd=['bash',f'{S}/pw.sh',f'spend{n}',f'{out}/{name}.json','1',*spec.split()]+(['-g',g] if g else [])
        subprocess.run(cmd,capture_output=True,timeout=1500)
        r={}
        def w(x):
            for c in x.get('suites',[]): w(c)
            for q in x.get('specs',[]): r[q['title']]=q['ok']
        w(json.load(open(f'{out}/{name}.json')))
        print(f"{name} ({time.time()-t:.0f}s)",*[('\n   NOTICED ' if not v else '\n   silent  ')+k[:110] for k,v in r.items()],flush=True)
    except Exception as e: print(name,'ERR',e,flush=True)
    finally:
        git('checkout','--','.'); dirty=server
print('done',flush=True)

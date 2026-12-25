import subprocess,sys,os,time
S='/tmp/claude-0/s/418817875839/scratchpad'; R=S+'/probe/artifacts/overhype-me/src/components/ai-picture/show/'
B="[[electric, on ? MUSIC_LEVEL : 0], [music, on ? 0 : MUSIC_LEVEL]]"
F={
'removed':('host.ts',"zap: (on) => sound?.zap(on),","zap: () => {},"),
'half':('sound.ts',B,"[[electric, on ? MUSIC_LEVEL / 2 : 0], [music, on ? MUSIC_LEVEL / 2 : MUSIC_LEVEL]]"),
'lingers':('sound.ts',"const ZAP_SNAP_S = 0.3;","const ZAP_SNAP_S = 30;"),
'faint-after':('sound.ts',B,"[[electric, on ? MUSIC_LEVEL : zapped ? MUSIC_LEVEL / 2 : 0], [music, on ? 0 : zapped ? MUSIC_LEVEL / 2 : MUSIC_LEVEL]]"),
'always':('sound.ts',"const on = live && (touching ||","const on = live && (true ||"),
}
n=sys.argv[1]
for k in sys.argv[2:]:
  f,a,b=F[k]; p=R+f; o=open(p).read(); assert o.count(a)==1,(k,o.count(a))
  t=o.replace(a,b)
  if k=='faint-after':
    t=t.replace("  const blend = (on: boolean, seconds: number) => {","  let zapped = false;\n  const blend = (on: boolean, seconds: number) => {\n    zapped ||= on;")
  if k=='lingers':
    import re; t,c=re.subn(r'let lastTouch = [^;]+;','let lastTouch = -Infinity;',t); assert c==1
  assert t!=o
  try:
    open(p,'w').write(t); time.sleep(1)
    r=subprocess.run(['bash',S+'/pr.sh','acceptance/drawingShow','-g','lightning','--repeat-each',n,'--workers','4'],capture_output=True,text=True,errors='replace')
  finally: open(p,'w').write(o)
  open(f'{S}/lf-{k}.log','w').write(r.stdout+r.stderr)
  print('##',k); print('\n'.join(l[:230] for l in r.stdout.splitlines() if l.startswith('LT') or 'passed' in l or 'failed' in l or 'Error:' in l or 'AssertionError' in l),flush=True)

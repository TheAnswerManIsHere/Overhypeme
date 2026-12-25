from making import W,C
SPEC='acceptance/makingPages.spec'
F={}
RED=(C,'@media (prefers-reduced-motion: reduce) {\n  *:not','@media (prefers-reduced-motion: no-such) {\n  *:not')
IMP=(W,'/** The page\'s own version of the scrolling areas','const MOVE = [{ transform: "none" }, { transform: "translateX(6px)" }];\nconst moved = new WeakSet<Element>();\nfunction forever(el: Element | null) { if (el && !moved.has(el)) { moved.add(el); el.animate(MOVE, { duration: 500, iterations: Infinity }); } }\nfunction go(el: Element | null) { if (el && !moved.has(el)) { moved.add(el); el.animate(MOVE, { duration: 60000 }); } }\n/** The page\'s own version of the scrolling areas')
for pg,cond in {'meme':'preview','overhype':'!preview'}.items():
    F['bounce_'+pg]=[IMP,(W,'<MoreBelow />','<MoreBelow bounce={!!(%s)} />'%cond),(W,'function MoreBelow() {','function MoreBelow({ bounce }: { bounce: boolean }) {'),(W,'<ChevronDown className="h-6 w-6 drop','<ChevronDown ref={bounce ? forever : undefined} className="h-6 w-6 drop')]
    F['load60_'+pg]=[IMP,(W,'<button type="button" onClick={onClose}','<button ref={(el) => { if (%s) go(el); }} type="button" onClick={onClose}'%cond)]
    F['foot60_'+pg]=[IMP,(W,'<MoreBelow />','<MoreBelow end={!!(%s)} />'%cond),(W,'function MoreBelow() {','function MoreBelow({ end }: { end: boolean }) {\n  const seen = useRef(false);'),(W,'  if (!more) return null;','  if (more) seen.current = true;\n  if (!more) return end && seen.current ? <span key="end" ref={go} aria-hidden="true" className="absolute right-2 top-0">·</span> : null;')]
F['clean']=[(W,' * @subsystem studio',' * @subsystem  studio')]
GREP={}
GREP={k:'both making pages work' for k in F}

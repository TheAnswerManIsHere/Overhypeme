import rep
from rep import G,H,C,IMG,SEC,LIST,P12,P2
SPEC=rep.SPEC
def card(css,cls=''): # both places, or the larger view alone
    a=[(G,IMG,'className="block h-auto w-full %s" style={{ %s }}'%(cls,css))]
    b=[(G,'<BandedExample src={open.examples.male} alt="An','<BandedExample large src={open.examples.male} alt="An'),(G,'function BandedExample({ src, alt }: { src: string; alt: string }) {','function BandedExample({ src, alt, large = false }: { src: string; alt: string; large?: boolean }) {'),(G,IMG,'className={large ? "block h-auto w-full %s" : "block h-auto w-full"} style={large ? { %s } : undefined}'%(cls,css))]
    return a,b
N={}
for n,css,cls in [('radius50','borderRadius: "50%"',''),('ellipse','clipPath: "ellipse(50% 50% at 50% 50%)"',''),('circle','clipPath: "circle(50%)"',''),('corner','clipPath: "polygon(14px 0, 100% 0, 100% 100%, 0 100%, 0 14px)"',''),('fitnone','','object-none'),('position','objectPosition: "0 12px"','object-contain'),('inset','clipPath: "inset(0 0 3px 0)"','')]:
    N['q12_%s_both'%n],N['q12_%s_large'%n]=card(css,cls)
WR='<span className="relative block overflow-hidden rounded">'
N['q12_foot_covered']=[(G,IMG+' loading="lazy" />',IMG+' loading="lazy" />\n      <span aria-hidden className="absolute inset-x-0 bottom-0 h-3 bg-black" />')]
N['q12_wrapper_round']=[(G,WR,'<span className="relative block overflow-hidden rounded-[30%]">')]
# must pass: nothing of the picture is cropped
OK12={'ok12_solid_band':[(G,'bottom-0 bg-black/75','bottom-0 bg-black')],
 'ok12_letterboxed':[(G,IMG,'className="block aspect-[1/2] w-full object-contain object-bottom"')],
 'ok12_square_corners':[(G,WR,'<span className="relative block overflow-hidden">')]}
def ins(x): return [(H,SEC,'      '+x+'\n'+SEC)]
Q2={
 'q2_checkboxes':ins('<div>{["fire","water"].map((t) => <label key={t}><input type="checkbox" /> {t}</label>)}</div>'),
 'q2_tabs':ins('<div role="tablist">{["#fire","#water"].map((t) => <span role="tab" key={t}>{t}</span>)}</div>'),
 'q2_menuitem':ins('<div role="menu"><div role="menuitem">#fire (2)</div></div>'),
 'q2_one_link':ins('<a href="/goat">#strength</a>'),
 'q2_address_only':ins('<a href="/goat?tags=fire">Hot stuff</a>'),
 'q2_icon_tags':ins('<button type="button"><svg width="10" height="10" />Tags</button>'),
 'q2_comma_list':ins('<p>Popular: <b>fire</b>, <b>water</b></p>'),
 'q2_clickable_div':ins('<div style={{ cursor: "pointer" }}>#fire</div>'),
 'q2_with_counts':ins('<ul><li>fire <small>2</small></li><li>water <small>2</small></li></ul>'),
 'q2_on_focus':[('src/components/ui/ListFilter.tsx','          onKeyDown={(e) => { if (e.key === "Escape"','          onFocus={() => { void fetch("/api/hashtags").then((r) => r.json()).then((d: { hashtags: { name: string }[] }) => setTimeout(() => setTags(d.hashtags.map((h) => h.name)), 400)); }}\n          onKeyDown={(e) => { if (e.key === "Escape"'),('src/components/ui/ListFilter.tsx','  const [text, setText] = useState(value);','  const [text, setText] = useState(value);\n  const [tags, setTags] = useState<string[]>([]);'),('src/components/ui/ListFilter.tsx','      {active && matches != null && (','      {tags.map((t) => <a key={t} href="/goat">#{t}</a>)}\n      {active && matches != null && (')],
 'q2_on_typing':[('src/components/ui/ListFilter.tsx','      {active && matches != null && (','      {active && <span>{["fire", "water"].map((t) => <i key={t}>{t}</i>)}</span>}\n      {active && matches != null && (')],
}
OK2={
 'ok2_placeholder':[('src/components/ui/ListFilter.tsx','placeholder={`Filter ${listName}`}','placeholder={`Filter ${listName} by words or hashtags`}')],
 'ok2_press_space':ins('<p>Press Space to continue</p>'),
 'ok2_kbd':ins('<p>Press <kbd>Space</kbd> to continue</p>'),
 'ok2_sentence':ins('<p>Tap a hashtag on a card, such as #fire, #water or #space, to see only those facts.</p>'),
 'ok2_bold_sentence':ins('<p>Tap <b>#fire</b> on a card to see facts about fire, or <b>#water</b> for water.</p>'),
 'ok2_help_link':ins('<p><a href="/help/facts">How hashtags work</a> <button type="button">What is a hashtag?</button></p>'),
 'ok2_rank':ins('<button type="button">#1</button>'),
}
F={**N,**{k:P12[k] for k in P12},**OK12,**Q2,**P2,**OK2}
I='interpretations are'; T='the Facts page has no'
one=[*N,*P12,*OK12]; two=[*Q2,*P2,*OK2]
GREP={**{k:I for k in one},**{k:T for k in two}}; PAIR=[]
for i in range(max(len(one),len(two))):
    a=one[i] if i<len(one) else None; b=two[i] if i<len(two) else None
    n='+'.join(x for x in (a,b) if x); PAIR.append(n)
    if a and b: F[n]=F[a]+F[b]; GREP[n]=I+'|'+T
F['q2_checkbox_label']=ins('<div><input type="checkbox" aria-label="fire" /><input type="checkbox" aria-label="water" /></div>'); F['q2_dashes']=ins('<p><i>fire</i> – <i>water</i></p>')
F['ok2_odd_link']=ins('<a href="http://">Odd</a>')
for k in ('q2_checkbox_label','q2_dashes','ok2_odd_link'): GREP[k]=T
TWO=[*two,'q2_checkbox_label','q2_dashes','ok2_odd_link']
F['ok12_letterbox_fits']=[(G,IMG,'className="block aspect-[4/5] w-full object-contain object-bottom"')]; GREP['ok12_letterbox_fits']=I

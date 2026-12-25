from making import G
H='src/pages/Home.tsx'; C='src/components/facts/hero/HeroFactCard.tsx'
IMG='className="block h-auto w-full"'; SEC='      <section className="max-w'
SPEC='acceptance/makingPages.spec acceptance/walkPageChanges'
LIST='<div>{["fire","water","space"].map((t) => <a key={t} href={`/goat?tags=${t}`}>#{t}</a>)}</div>'
P12={
 'p12_none':[(G,IMG,'className="block h-auto w-full object-none"')],
 'p12_position':[(G,IMG,'className="block h-auto w-full object-contain" style={{ objectPosition: "0 40px" }}')],
 'p12_clip':[(G,IMG,'className="block h-auto w-full" style={{ clipPath: "inset(0 0 0 12%)" }}')],
 'p12_zoom':[(G,IMG,'className="block h-auto w-full scale-125"')],
 'p12_large_none':[(G,'<BandedExample src={open.examples.male} alt="An','<BandedExample fit="object-none" src={open.examples.male} alt="An'),(G,'function BandedExample({ src, alt }: { src: string; alt: string }) {','function BandedExample({ src, alt, fit = "" }: { src: string; alt: string; fit?: string }) {'),(G,IMG,'className={`block h-auto w-full ${fit}`}')],
 'p12_band_unseen':[(G,'absolute inset-x-0 bottom-0 bg-black/75','absolute inset-x-0 bottom-0 opacity-0 bg-black/75')],
 'p12_word_only':[(G,'absolute inset-x-0 bottom-0 bg-black/75','absolute left-0 bottom-0 bg-black/75')],
 'p12_words_below':[(G,'<section className="space-y-2" aria-labelledby="gag-options-heading">','<section className="flex flex-col-reverse" aria-labelledby="gag-options-heading">')],
 'p12_two_columns':[(G,'gags.length > 2 ? "grid-cols-3" : "grid-cols-2"','"grid-cols-2"')],
 'p12_not_larger':[(G,'{open.examples.male && <BandedExample','{open.examples.male && <div className="w-24"><BandedExample'),(G,'alt="An example of this visual interpretation" />}','alt="An example of this visual interpretation" /></div>}')],
 'p12_wrong_picture':[(G,'<BandedExample src={open.examples.male} alt="An','<BandedExample src={gags[0]!.examples.male!} alt="An')],
}
P2={
 'p2_links':[(H,SEC,'      '+LIST+'\n'+SEC)],
 'p2_plain_words':[(H,SEC,'      <p><span>fire</span> <span>water</span></p>\n'+SEC)],
 'p2_select':[(H,SEC,'      <select aria-label="Pick one"><option>Any</option><option>#fire</option></select>\n'+SEC)],
 'p2_late':[(H,'export default function Home() {','function Late() { const [t, s] = useState<string[]>([]); useEffect(() => { void fetch("/api/hashtags").then((r) => r.json()).then((d: { hashtags: { name: string }[] }) => setTimeout(() => s(d.hashtags.map((h) => h.name)), 100)); }, []); return <div>{t.map((n) => <a key={n} href="/goat">#{n}</a>)}</div>; }\nexport default function Home() {'),(H,SEC,'      <Late />\n'+SEC)],
 'p2_tags_link':[(H,SEC,'      <a href="/discover"># Tags</a>\n'+SEC)],
 'p2_sideways_only':[(H,SEC,'      {freeList && '+LIST+'}\n'+SEC)],
 'p2_message_only':[(H,SEC,'      {rotateMessage && '+LIST+'}\n'+SEC)],
 'p2_computer_only':[(H,SEC,'      <div className="hidden md:block short:hidden">'+LIST+'</div>\n'+SEC)],
 'p2_in_panel':[('src/components/facts/FactsSlimRow.tsx','{panel === "filter" && <div className="px-4 pb-2">{filter}</div>}','{panel === "filter" && <div className="px-4 pb-2">{filter}<a href="/goat?tags=fire">#fire</a></div>}')],
}
CH='          {selectedTags.length > 0 && <PickedTags tags={selectedTags} onClear={clearTag} />}\n'
P3={
 'p3_card_link_lost':[(C,'href={tagHref(tag)}','href="/goat"'),(H,SEC,'      '+LIST+'\n'+SEC)],
 'p3_chips_above':[(H,CH,''),(H,'          {short ? (\n',CH+'          {short ? (\n')],
 'p3_chips_in_list':[(H,CH,''),(H,'\n      </section>\n    </Layout>','\n'+CH+'      </section>\n    </Layout>')],
 'p3_chip_unnamed':[(H,'<span className="truncate">#{tag}</span>','')],
 'p3_chip_unseen':[(H,'className="inline-flex items-center gap-1.5 max-w-full','className="opacity-0 inline-flex items-center gap-1.5 max-w-full')],
 'p3_sideways_hidden':[(H,'{selectedTags.length > 0 && <PickedTags','{!short && selectedTags.length > 0 && <PickedTags')],
 'p3_no_touch':[(C,'<Link key={tag} href={tagHref(tag)}','<Link key={tag} onTouchEnd={(e) => e.preventDefault()} href={tagHref(tag)}')],
 'p3_clear_no_touch':[(H,'          onClick={() => onClear(tag)}\n','          onTouchEnd={(e) => e.preventDefault()}\n          onClick={() => onClear(tag)}\n')],
 'p3_clear_dead':[(H,'          onClick={() => onClear(tag)}\n','')],
 'p3_clears_all':[(H,'tags: selectedTags.filter((t) => t !== tag)','tags: []')],
 'p3_not_filtering':[(H,"...(selectedTags.length ? { hashtag: selectedTags.join(\",\") } : {}),",'')],
 'p3_first_only':[(H,'hashtag: selectedTags.join(",")','hashtag: selectedTags[0]')],
}
F={**P12,**P2,**P3}; GREP={**{k:'interpretations are' for k in P12},**{k:'the Facts page has no' for k in P2},**{k:'a hashtag tapped' for k in P3}}
PAIR={}
_o=[*P2,*P3]
for i,k in enumerate(_o):
    a=list(P12)[i] if i<len(P12) else None
    n=(a+'+' if a else '')+k; PAIR[n]=(P12[a] if a else [])+F[k]; GREP[n]=(GREP[a]+'|' if a else '')+GREP[k]
F.update(PAIR)

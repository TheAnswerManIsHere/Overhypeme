B='src/components/search/GlobalSearchBox.tsx'; D='src/pages/FactDetail.tsx'
SPEC='acceptance/walkPageChanges acceptance/factListOneAtATime'
F={
 'sugg_card':[(B,'                  {row.content}\n','                  <div data-testid="hero-fact-card">{row.content}</div>\n')],
 'sugg_picture':[(B,'                  {row.content}\n','                  <img src="/images/logo.svg" alt="The fact" width={20} height={20} />{row.content}\n')],
 'sugg_tall':[(B,'"cursor-pointer px-3 py-2 text-sm','"min-h-[120px] cursor-pointer px-3 py-2 text-sm')],
 'sugg_dead':[(B,'onClick={() => choose(row)}','onClick={() => {}}')],
 'gallery_repeats':[(D,'        {/* Comments — list first','        <button type="button">Make a meme of this</button>\n        {/* Comments — list first')],
 'creator_on_facts':[('src/pages/CreatorPage.tsx','TABS.find((t) => c.counts[t.kind] > 0)?.kind ?? "memes"','"facts" as CreatorListKind')],
}
GREP={k:'search suggestions keep' for k in F}
GREP['gallery_repeats']="offers Make a meme once"; GREP['creator_on_facts']="opens on the first tab with something"

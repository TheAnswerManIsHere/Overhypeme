from facts import H,L,M,F as OF
SPEC='acceptance/factListOneAtATime'
LAST='one swipe on from the last|one swipe out of either|outward from the first|the foot of the page is'; ONE='a list of one fact'; Z='a drag moves the zoomed'; FP='still moves one card a swipe'
G1='(page.openEnds && to !== "free" && here && Math.abs((restOf(facts[to]!.id) ?? 0) - window.scrollY) <= 1) return "free";'
F={
 'last_held':OF['last_held'],
 'wheel_end_held':OF['wheel_end_held'],
 'wheel_end_held2':OF['wheel_end_held']+[(H,G1,'(false) return "free";')],
 'single_owned':OF['single_owned'],
 'single_snaps':OF['single_owned']+[(H,'(pastEnd() || aboveStart() || window.scrollY <= 0)','(false)')],
 'zoom_owned':OF['zoom_owned'],
 'zoom_finger':[(H,'if (pinching || pageZoomed()) { stop(); gesture = null; return; }','if (pinching) { stop(); gesture = null; return; }'),(H,'    if (pageZoomed()) return; // the page is the reader','    // the page is the reader')],
 'facts_last_low':OF['facts_page_last_low'],
 'facts_last_never':[(M,'height: "35svh"','height: "0px"'),('src/pages/Home.tsx','              <LoadMore hasMore','              <style>{"[data-testid=footer-pricing], footer { display: none !important }"}</style>\n              <LoadMore hasMore')],
 'facts_stops_early':[(H,'  return Math.min(count - 1, Math.max(0, startIdx + dir));','  return Math.min(count - (count === 6 ? 2 : 1), Math.max(0, startIdx + dir));')],
}
GREP={'last_held':LAST,'wheel_end_held':LAST,'wheel_end_held2':LAST,'single_owned':ONE,'single_snaps':ONE,'zoom_owned':Z,'zoom_finger':Z,'facts_last_low':FP,'facts_last_never':FP,'facts_stops_early':FP}
F['clean']=[(H,' * @subsystem public-site',' * @subsystem  public-site')]
F['last_pulled_back']=OF['last_pulled_back']; F['first_held']=OF['first_held']
F['all_held']=OF['last_held']+OF['first_held']
for k in ('last_held','clean','last_pulled_back'): GREP[k]='one swipe on from the last'
GREP['first_held']='one swipe back from the first'

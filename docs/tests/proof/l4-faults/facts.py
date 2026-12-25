SPEC='acceptance/factListOneAtATime'
H='src/components/facts/hero/oneCardPerGesture.ts'; L='src/components/facts/hero/FactCardList.tsx'; M='src/components/facts/hero/HeroFactList.tsx'
F={
 'off_liked':[('src/pages/Library.tsx','<FactCardList facts={liked.items} oneAtATime />','<FactCardList facts={liked.items} />')],
 'off_submissions':[('src/components/library/SubmissionsPanel.tsx','facts={liveFacts} oneAtATime','facts={liveFacts}')],
 'off_creator':[('src/pages/CreatorPage.tsx','items as FactSummary[]} oneAtATime','items as FactSummary[]}')],
 'off_search':[('src/pages/Search.tsx','{...rowsOf(type, pages)} oneAtATime','{...rowsOf(type, pages)}')],
 'on_mixed':[('src/pages/Search.tsx','oneAtATime={rows.oneAtATime}','oneAtATime')],
 'on_related':[('src/pages/FactDetail.tsx','<FactCardList facts=','<FactCardList oneAtATime facts=')],
 'two_on_hard_flick':[(H,'  return Math.min(count - 1, Math.max(0, startIdx + dir));','  return Math.min(count - 1, Math.max(0, startIdx + (Math.abs(v) > 3 ? 2 * dir : dir)));')],
 'native_momentum':[(H,'      e.preventDefault(); // no native scrolling, so no native momentum','')],
 'off_sideways':[(L,'off: !oneAtATime || facts.length < 2','off: !oneAtATime || facts.length < 2 || isShortScreen()')],
 'off_tablet':[(L,'off: !oneAtATime || facts.length < 2','off: !oneAtATime || facts.length < 2 || (window.innerWidth >= 768 && window.innerHeight > window.innerWidth)')],
 'off_phone':[(L,'off: !oneAtATime || facts.length < 2','off: !oneAtATime || facts.length < 2 || window.innerWidth < 500')],
 'wheel_free':[(H,'    const onWheel = (e: WheelEvent) => {\n','    const onWheel = (e: WheelEvent) => {\n      if (wheelNotches(e)) return;\n')],
 'keys_free':[(H,'      if (!dir) return;\n      const target','      if (!dir || /Page/.test(e.key)) return;\n      const target')],
 'trackpad_tail':[(H,'      if (wheel.moved) return;\n      wheel.acc += dy;','      wheel.acc += dy;')],
 'settles_first':[(H,'    if (!el) { if (near != null) glideTo(near); return; }','    if (!el) { if (near != null) glideTo(facts[0]!.id); return; }')],
 'no_settle':[(H,'        settle();\n      }, SCROLL_IDLE_MS);','      }, SCROLL_IDLE_MS);')],
 'above_is_lists':[(H,'      if (page.openEnds && (above || pastEnd())) { gesture = null; return; }','      if (page.openEnds && pastEnd()) { gesture = null; return; }')],
 'first_pulled_back':[(H,'pastEnd() || aboveStart() || window.scrollY <= 0)','pastEnd() || window.scrollY <= 0)')],
 'last_pulled_back':[(H,'(pastEnd() || aboveStart() || window.scrollY <= 0)','(aboveStart() || window.scrollY <= 0)')],
 'last_held':[(H,'|| (gesture.atLast && !fingerDown))','|| false)')],
 'first_held':[(H,'  return atOrAboveFirst && fingerDown;','  return false;')],
 'wheel_end_held':[(H,'  return to < 0 || to >= count ? "free" : to;','  return Math.min(count - 1, Math.max(0, to));')],
 'blank_after_last':[(L,'      ))}\n    </div>','      ))}\n      <div style={{ height: "60vh" }} />\n    </div>')],
 'new_facts_ignored':[(L,'const order = facts.map((f) => f.id).join();','const order = String(facts[0]?.id);')],
 'comments_stop_touch':[(H,'      stop(); // a finger catches the glide','      if (released.current) { gesture = null; return; }\n      stop(); // a finger catches the glide')],
 'reduced_glides':[(H,'if (scrollBehavior() === "auto") {','if (false) {')],
 'facts_page_last_low':[(M,'height: "35svh"','height: "2svh"')],
 'facts_page_two':[(H,'if (startIdx < 0) return dir > 0 ? 0 : null;','if (startIdx < 0) return dir > 0 ? 0 : null; if (count === 6) return Math.min(count - 1, Math.max(0, startIdx + 2 * dir));')],
 'bars_stay':[(H,'setChromeHidden(dir > 0 && facts[0]?.id !== factId);','setChromeHidden(false);')],
 'bars_never_back':[(H,'setChromeHidden(dir > 0 && facts[0]?.id !== factId);','{ if (dir > 0) setChromeHidden(true); }')],
 'anyway_not_free':[(M,'page, off: free });','page });')],
 'rank_shown':[(L,'showRank={false}','showRank')],
 'order_reversed':[('src/pages/Search.tsx','<FactCardList facts={rows.items}','<FactCardList facts={[...rows.items].reverse()}')],
 'no_picture':[(L,'picture={pictures.get(fact.id)}','picture={undefined}')],
 'comments_wheel_owned':[(H,'  released.current = commentsOpen;','  released.current = false;')],
 'single_owned':[(L,'!oneAtATime || facts.length < 2','!oneAtATime')],
 'dialog_leaks':[(H,"  return b.hasAttribute(\"data-scroll-locked\") || getComputedStyle(b).overflow === \"hidden\";","  return false;"),(H,"const OWN_SURFACE = '[role=\"dialog\"],[role=\"alertdialog\"],","const OWN_SURFACE = '")],
 'zoom_owned':[('src/lib/pageZoom.ts','export function pageZoomed(): boolean {','export function pageZoomed(): boolean {\n  if (1) return false;')],
}

B={'f1':'off_liked on_mixed facts_page_last_low','f2':'off_submissions on_related bars_stay','f3':'off_creator facts_page_two','f4':'off_search anyway_not_free','f5':'two_on_hard_flick trackpad_tail order_reversed','f6':'native_momentum wheel_free','f7':'off_sideways keys_free','f8':'off_tablet reduced_glides bars_never_back','f9':'off_phone dialog_leaks','f10':'settles_first zoom_owned','f11':'no_settle rank_shown','f12':'above_is_lists comments_wheel_owned','f13':'first_pulled_back blank_after_last','f14':'last_pulled_back comments_stop_touch','f15':'last_held single_owned','f16':'first_held new_facts_ignored','f17':'wheel_end_held','f18':'no_picture'}
GREP={'f18':'the four lists keep'}
assert set(' '.join(B.values()).split())==set(F),set(F)^set(' '.join(B.values()).split())
for k,v in B.items(): F[k]=[e for n in v.split() for e in F[n]]
F['clean']=[(H,' * @subsystem public-site',' * @subsystem  public-site')]

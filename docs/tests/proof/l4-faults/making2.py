from making import *
SPEC='acceptance/makingPages.spec'
F.update({
 'pic_cut_top':[(G,'className="block h-auto w-full"','className="-mt-6 block h-auto w-full"')],
 'pic_cut_sides':[(G,'className="block h-auto w-full"','className="block h-auto w-[130%] max-w-none"')],
})
def foot_first(t):
    a=t.index('      {foot && ('); b=t.index('      )}\n',a)+len('      )}\n'); blk=t[a:b]
    t=t[:a]+t[b:]; return t.replace('      {preview && (',blk.replace('<div ref={button} ','<div ref={button} style={{ order: 9 }} ')+'      {preview && (',1)
def sharing_first(t):
    a=t.index('      <section className="space-y-2" aria-label="Sharing">'); b=t.index('</section>\n',a)+len('</section>\n'); blk=t[a:b]
    t=t[:a]+t[b:]; return t.replace('      {signedIn && (\n        <CaptionWhoControl',blk+'      {signedIn && (\n        <CaptionWhoControl',1)
F['order_foot_first']=[(W,foot_first,'')]
F['order_sharing_dom']=[(S2,sharing_first,'')]
KB='both making pages work'; IN='interpretations are'
GREP={k:KB for k in F if k.startswith('order_')}; GREP.update({k:IN for k in F if k.startswith(('pic_','band_','large_','cards_'))})

F['none']=[(W,' * @subsystem studio',' * @subsystem  studio')]
FV='on a first visit'
GREP.update({'none':KB+'|'+IN,'motion_arrow':KB,'help_escape_leaves':FV,'foot_scrolls':'stay put','cards_stacked':IN,'pic_squashed':IN})
F['help_escape_leaves2']=[('src/components/meme-builder/wizard/MemeBuilderWizard.tsx','e.key !== "Escape" || e.defaultPrevented || dialogOpen() || document.querySelector(OPEN_LAYERS)','e.key !== "Escape"')]
GREP['help_escape_leaves2']=FV
F['full']=F['none']
GREP.update({k:'a swipe up or down moves the page' for k in ['slider_takes_touch','slider_holds_page','preview_holds_page']})

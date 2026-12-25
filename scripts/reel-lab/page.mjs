/**
 * Two pages. The viewing page is blind: clips are lettered in a different order
 * for each gag, and no engine is named in the page, a file name or a file's
 * metadata; the key is written somewhere else. The report names engines, so it
 * is never opened before the scoring is done.
 */
import { createHash } from "node:crypto";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (n) => `$${n.toFixed(2)}`;

/** Letters for one gag's clips, in an order only the secret decides. */
export function letters(gagId, engineIds, secret) {
  const order = [...engineIds].sort((a, b) => {
    const h = (e) => createHash("sha256").update(`${secret}|${gagId}|${e}`).digest("hex");
    return h(a) < h(b) ? -1 : 1;
  });
  return Object.fromEntries(order.map((e, i) => [e, String.fromCharCode(65 + i)]));
}

/**
 * What a score is saved under: the clip itself, as it arrived. A letter is not
 * enough, since letters move with every new secret and every added engine. The
 * secret keeps the id from being matched to a file by anyone holding the page.
 */
export function clipId(secret, bytes) {
  return createHash("sha256").update(`${secret}|`).update(bytes).digest("hex").slice(0, 16);
}

const HEAD = (title, about, css) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="claude:search" content="${esc(about)}">
<meta name="viewport" content="width=device-width,initial-scale=1"><style>
*{box-sizing:border-box;min-width:0}html{scroll-padding-top:64px}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif;overflow-x:clip}
h1{font-size:clamp(30px,5vw,46px);line-height:1.05;margin:0 0 10px}h2{font-size:26px;line-height:1.15;margin:0 0 6px}
p{margin:0 0 10px;max-width:70ch}main,header{padding:28px max(4vw,16px)}section{padding-block:32px;border-top:1px solid var(--line)}
nav{position:sticky;top:0;z-index:2;display:flex;gap:6px;overflow-x:auto;padding:8px max(4vw,16px);background:var(--bg);border-block:1px solid var(--line)}
nav a{flex:none;padding:10px 12px;color:var(--ink)}
:focus-visible{outline:3px solid var(--hot);outline-offset:2px}
${css}</style></head><body>`;

export function viewingPage(gags, { standIns, blind = true }) {
  const data = JSON.stringify(gags).replace(/</g, "\\u003c");
  return `${HEAD(blind ? "Reel blind viewing" : "Reel side by side", !blind ? "A viewing page for short video clips. For each gag, the first version and the later ones play side by side, named, and the viewer scores each one. Dark screening-room look." : "A blind viewing page for short video clips. For each gag, clips A, B, C and so on play side by side, lined up at the setup, the proof shot or the reaction, and the viewer scores each one. Dark screening-room look.", `
:root{color-scheme:dark;--bg:#121110;--ink:#f3efe8;--soft:#b9b1a4;--line:#38342f;--panel:#1e1c1a;--hot:#ff7a3d}
.soft{color:var(--soft)}.note{background:var(--hot);color:#1a0d05;padding:12px max(4vw,16px);font-weight:600}
.bar{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}
button{min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink);font:inherit;cursor:pointer}
button[aria-pressed=true]{background:var(--hot);border-color:var(--hot);color:#1a0d05;font-weight:700}
.clips{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:18px}.tall .clips{grid-template-columns:repeat(auto-fill,minmax(210px,1fr))}
article{background:var(--panel);border-radius:10px;overflow:hidden}video{display:block;width:100%;background:#000;aspect-ratio:16/9}.tall video{aspect-ratio:9/16}
.stills{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin:2px 0 0}.stills figure{margin:0}.stills img{display:block;width:100%}.stills figcaption{font-size:13px;color:var(--soft);padding:4px 6px}
.score{padding:10px 12px 14px}.score .bar{margin:6px 0;gap:4px}.score button{padding:0;width:44px}h3{margin:0;font-size:22px}
summary{min-height:44px;padding-top:10px;cursor:pointer}details pre{font:14px/1.5 system-ui,sans-serif;background:var(--bg);margin:0}textarea{width:100%;min-height:52px;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:8px;font:inherit}
pre{white-space:pre-wrap;background:var(--panel);padding:14px;border-radius:8px}`)}
${standIns ? '<div class="note">Dry run: these are stand-in shapes made on this computer. No engine drew them, and there is nothing to score.</div>' : ""}
<header>${blind ? "" : `<h1>Muse, prompt by prompt</h1><p class="soft">Same gag, different prompt. The words sent are under each clip. Line the clips up at the setup, the proof shot or the reaction, then score each from 1 (does not work) to 5 (would share it).</p></header>`}${!blind ? "" : `<h1>Which one is funniest?</h1><p class="soft">Same gag, different engines, names hidden. Line the clips up at the setup, the proof shot or the reaction, then score each from 1 (does not work) to 5 (would share it). Letters are shuffled again for each gag, so A can be a different engine every time.</p></header>`}
<nav id="nav"></nav><main id="main"></main>
<main><section><h2>Your scores</h2><p class="soft">Copy these back into the chat.</p><div class="bar"><button id="copy">Copy scores</button><span id="copied" role="status"></span></div><pre id="out">Nothing scored yet.</pre></section></main>
<script>{
const G=${data};
const KEY='reel-scores';let S={};try{S=JSON.parse(localStorage.getItem(KEY))||{}}catch{}
S=window.claude?.hot?.data?.S??S;window.claude?.hot?.snapshot?.(()=>({S}));
const el=(t,p={},...k)=>{const e=Object.assign(document.createElement(t),p);e.append(...k);return e};
const out=document.getElementById('out');
const text=()=>G.map(g=>{const r=g.clips.map(c=>[c.letter,S[c.id]]).filter(([,s])=>s&&(s.n||s.t));return r.length?g.title+': '+r.map(([l,s])=>l+' '+(s.n||'-')+(s.t?' ('+s.t+')':'')).join(', '):''}).filter(Boolean).join('\\n')||'Nothing scored yet.';
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(S))}catch{}out.textContent=text()};
for(const g of G){
  document.getElementById('nav').append(el('a',{href:'#'+g.id,textContent:g.title}));
  const vids=[],bar=el('div',{className:'bar'}),snd=el('div',{className:'bar'}),grid=el('div',{className:'clips'});
  const from=b=>{for(const v of vids){v.currentTime=v._b[b];v.play().catch(()=>{})}};
  for(const [b,l] of [['setup','Play all from the setup'],['proof','From the proof shot'],['reaction','From the reaction']])bar.append(el('button',{textContent:l,onclick:()=>from(b)}));
  bar.append(el('button',{textContent:'Pause',onclick:()=>vids.forEach(v=>v.pause())}));
  const hear=i=>{vids.forEach((v,j)=>v.muted=j!==i);[...snd.querySelectorAll('button')].forEach((b,j)=>b.setAttribute('aria-pressed',j-1===i))};
  snd.append(el('button',{textContent:'Sound off',onclick:()=>hear(-1)}));
  g.clips.forEach((c,i)=>{
    const v=el('video',{src:c.src,muted:true,playsInline:true,controls:true,preload:'metadata'});v._b=c.beats;vids.push(v);
    snd.append(el('button',{textContent:'Hear '+c.letter,onclick:()=>hear(i)}));
    const id=c.id,s=()=>S[id]??={},pts=el('div',{className:'bar'});
    const mark=()=>[...pts.children].forEach((b,n)=>b.setAttribute('aria-pressed',S[id]?.n===n+1));
    for(let n=1;n<6;n++){const b=el('button',{textContent:n,onclick:()=>{s().n=n;mark();save()}});b.setAttribute('aria-label',g.title+' '+c.letter+': '+n+' of 5');pts.append(b)}mark();
    const t=el('textarea',{id:'n-'+id,placeholder:'What is wrong or right with it',value:S[id]?.t||'',oninput:e=>{s().t=e.target.value;save()}});t.setAttribute('aria-label','Note on '+g.title+' '+c.letter);
    const st=el('div',{className:'stills'},...['setup','proof','reaction'].map(b=>el('figure',{},el('img',{src:c.stills[b],alt:c.letter+' at the '+b,loading:'lazy'}),el('figcaption',{textContent:b}))));
    grid.append(el('article',{},v,st,el('div',{className:'score'},el('h3',{textContent:c.letter}),pts,t,...(c.prompt?[el('details',{},el('summary',{textContent:'Read the prompt'}),el('pre',{textContent:c.prompt}))]:[]))));
  });
  hear(-1);
  document.getElementById('main').append(el('section',{id:g.id,className:g.shape==='9:16'?'tall':''},el('h2',{textContent:g.title}),el('p',{textContent:g.fact}),el('p',{className:'soft',textContent:'The shot that proves it: '+g.proof}),bar,snd,grid));
}
save();
document.getElementById('copy').onclick=()=>navigator.clipboard.writeText(text()).then(()=>document.getElementById('copied').textContent='Copied',()=>document.getElementById('copied').textContent='Select the text below and copy it');
}</script></body></html>`;
}

export function reportPage({ gags, clips, engines, budget, estimate, ceiling, proofs }) {
  const pct = (t, all) => `${(t / all) * 100}%`;
  const list = (items) => items.map((i) => `<li class="${i.level}">${esc(i.text)}</li>`).join("");
  const gagHtml = gags.map((g) => {
    const mine = clips.filter((c) => c.gag.id === g.id);
    const { brief } = g;
    const { voice, findings } = mine[0].timing;
    const layouts = new Map();
    for (const c of mine) layouts.set(c.hash, [...(layouts.get(c.hash) ?? []), c]);
    return `<section id="${g.id}"><h2>${esc(g.card.title)}</h2><p>“${esc(voice.words)}”${brief.speech.length ? ` <b>Then STAR says:</b> “${esc(brief.speech[0].line)}”` : ""}</p>
<div class="time" role="img" aria-label="Timing of the reel"><div class="row">${brief.beats.map((b) => `<span class="${b.role}" style="left:${pct(b.at[0], brief.seconds)};width:${pct(b.at[1] - b.at[0], brief.seconds)}">${b.cut ? "✂ " : ""}${b.role} ${b.at[0]}–${b.at[1]} s</span>`).join("")}</div>
<div class="row"><span class="voice" style="left:${pct(voice.start, brief.seconds)};width:${pct(voice.end - voice.start, brief.seconds)}">narrator</span>${brief.speech.map((s) => `<span class="star" style="left:${pct(s.from, brief.seconds)};width:${pct(s.line.split(" ").length / 2.5, brief.seconds)}">STAR</span>`).join("")}</div></div>
<ol>${brief.beats.map((b) => `<li><b>${b.role}</b> ${esc(b.see.replaceAll(/\{(\w+)\}/g, (_, k) => (k === "their" ? "STAR's" : "STAR")))}</li>`).join("")}</ol>
${findings.length ? `<ul class="finds">${list(findings)}</ul>` : ""}
<h3>What a clip is scored on, and whether a cold reader of the prompt pictured it</h3>
<ul class="marks">${g.brief.check.map((s, i) => {
  const marks = [...layouts.values()].map(([c]) => c.reading?.marks[i].mark ?? "unread");
  const yes = marks.filter((m) => m === "yes").length;
  return `<li class="${yes === marks.length ? "" : "warn"}">${esc(s)} <span>${yes} of ${marks.length}</span></li>`;
}).join("")}</ul>
<h3>Prompts</h3>${[...layouts.values()].map((same) => `<details><summary>${esc(same.map((c) => c.engine.name).join(", "))}</summary><pre>${esc(same[0].request.input.prompt)}</pre>${same.map((c) => c.lint.length ? `<p><b>${esc(c.engine.name)}</b></p><ul class="finds">${list(c.lint)}</ul>` : "").join("")}</details>`).join("")}</section>`;
  }).join("");
  const max = Math.max(...engines.map((e) => e.usd));
  return `${HEAD("Reel bake-off dry run", "A dry-run report for a video engine comparison: planned clips and their cost, the timing of each gag, what a cold reader pictured from each prompt, and the exact prompts per engine. White page with an orange cost band.", `
:root{color-scheme:light dark;--bg:light-dark(#fff,#141312);--ink:light-dark(#1b1815,#f1ece4);--soft:light-dark(#5e574e,#b9b1a4);--line:light-dark(#ddd6cc,#38342f);--panel:light-dark(#f6f2ec,#1f1d1b);--hot:light-dark(#d9480f,#ff7a3d)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
header{background:#ff7a3d;color:#1a0d05}header .fig{font-size:clamp(40px,9vw,84px);font-weight:800;line-height:1}
.cost{display:grid;grid-template-columns:minmax(0,11em) minmax(0,1fr);gap:8px 12px;max-width:900px;margin-top:18px}.cost i{display:block;height:100%;min-height:22px;background:#1a0d05}.cost div{display:flex;gap:8px;align-items:center;white-space:nowrap}
.time{margin:14px 0}.row{position:relative;height:34px;margin-bottom:4px}.row span{position:absolute;inset-block:0;padding:6px 8px;font-size:13px;overflow:hidden;white-space:nowrap;border-right:2px solid var(--bg);background:var(--panel)}.row .proof{background:#ff7a3d;color:#1a0d05;font-weight:700}.row .voice{background:var(--ink);color:var(--bg)}.row .star{background:#2f6fdb;color:#fff}
h3{font-size:17px;margin:18px 0 6px}ul,ol{padding-left:1.2em;max-width:80ch}.marks span{color:var(--soft)}.error,.marks .warn{color:var(--hot)}.finds{font-size:15px}
summary{min-height:44px;display:flex;align-items:center;cursor:pointer}summary::before{content:"+ ";white-space:pre}pre{white-space:pre-wrap;background:var(--panel);padding:14px;font:14px/1.5 ui-monospace,monospace}`)}
<header><h1>The first round would cost about</h1><div class="fig">${money(estimate)}</div>
<p>${clips.length} clips from ${engines.length} engines on ${gags.length} stagings of the eight gags. Nothing has been sent or paid for. The harness sets aside at most ${money(ceiling)} of the ${money(budget)} left, so ${money(budget - ceiling)} stays for retries.</p>
<div class="cost">${engines.map((e) => `<b>${esc(e.name)}</b><div><i style="width:${(e.usd / max) * 60}%"></i>${money(e.usd)}, ${e.clips} clip${e.clips === 1 ? "" : "s"}</div>`).join("")}</div></header>
<nav>${gags.map((g) => `<a href="#${g.id}">${esc(g.card.title)}</a>`).join("")}<a href="#proof">Does it work</a></nav>
<main>${gagHtml}<section id="proof"><h2>Does the harness work?</h2><p>Each step was run on stand-in clips with a known fault put in, and refusals were tried on purpose.</p><ul>${proofs.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></section></main></body></html>`;
}

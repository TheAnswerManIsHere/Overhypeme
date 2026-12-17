// Makes one Layout-step example picture (public/images/layout-examples/).
// Usage: node scripts/process-layout-example.cjs <input> <output.webp> <landscape|square|portrait>
// Checks the ratio is within 2% of the shape, centre-crops to the exact shape,
// resizes to 2x its largest display size, bakes in the blur, writes WebP.
const { chromium } = require('playwright');
const fs = require('fs');
const [input, output, shape] = process.argv.slice(2);
const SIZE = { landscape: [192, 108], square: [144, 144], portrait: [108, 192] }[shape];
const BLUR_PX = 2;
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const src = 'data:image/*;base64,' + fs.readFileSync(input).toString('base64');
  const r = await p.evaluate(async ([src, w, h, blur]) => {
    const img = new Image(); img.src = src; await img.decode();
    const want = w / h, got = img.naturalWidth / img.naturalHeight;
    const off = Math.abs(got - want) / want;
    if (off > 0.02) return { error: `ratio ${got.toFixed(4)} is ${(off * 100).toFixed(1)}% off ${want.toFixed(4)}`, nw: img.naturalWidth, nh: img.naturalHeight };
    let sw = img.naturalWidth, sh = img.naturalHeight;
    if (got > want) sw = sh * want; else sh = sw / want;
    const sx = (img.naturalWidth - sw) / 2, sy = (img.naturalHeight - sh) / 2;
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.filter = `blur(${blur}px)`;
    // Draw a margin wider so the blur has no dark edge, then keep the centre.
    const m = blur * 3;
    x.drawImage(img, sx, sy, sw, sh, -m, -m * (h / w), w + 2 * m, h + 2 * m * (h / w));
    return { data: c.toDataURL('image/webp', 0.82), nw: img.naturalWidth, nh: img.naturalHeight };
  }, [src, SIZE[0], SIZE[1], BLUR_PX]);
  await b.close();
  if (r.error) { console.error(`REFUSED ${input}: ${r.error} (${r.nw}x${r.nh})`); process.exit(2); }
  fs.writeFileSync(output, Buffer.from(r.data.split(',')[1], 'base64'));
  console.log(`${output}: from ${r.nw}x${r.nh}, ${SIZE.join('x')}, ${fs.statSync(output).size} bytes`);
})();

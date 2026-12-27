// End-to-end test for Rewind. Needs: node 18+, playwright (npm i -D playwright && npx playwright install chromium)
//   node test/run.mjs
// Serves the repo over http, spoofs GPS at Pike Place Market, replaces data/seattle.json with
// test/fixtures/seattle-sample.json and every Commons image with a labelled placeholder, then
// drives the app through normal mode, the timeline, radius/vintage toggles, and test mode.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer(async (req, res) => {
  let f = path.join(root, decodeURIComponent(req.url.split('?')[0])); if (f.endsWith('/')) f += 'index.html';
  try { const b = await readFile(f); res.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' }); res.end(b); }
  catch { res.writeHead(404); res.end('nope'); }
}).listen(0);
const port = server.address().port, base = `http://127.0.0.1:${port}/`;
const placeholder = (label, fill) => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="100%" height="100%" fill="${fill || `hsl(${(label.length * 37) % 360} 40% 35%)`}"/><text x="50%" y="50%" font-size="60" fill="#fff" text-anchor="middle" font-family="sans-serif">${label.replace(/[<&]/g, '')}</text></svg>`;

let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };

const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }); // fake camera: green test pattern
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, geolocation: { latitude: 47.6097, longitude: -122.3422 }, permissions: ['geolocation', 'camera'] });
await ctx.route(/\/data\/seattle\.json$/, async r => r.fulfill({ contentType: 'application/json', body: await readFile(path.join(root, 'test/fixtures/seattle-sample.json')) }));
await ctx.route(/commons\.wikimedia\.org\/w\/index\.php\?title=Special:Redirect/, r => { const m = decodeURIComponent(r.request().url()).match(/file\/(.+?)&/); r.fulfill({ contentType: 'image/svg+xml', body: placeholder(m ? m[1].replace(/ sample\.jpg$/, '') : '?') }); });
await ctx.route(/en\.wikipedia\.org\/w\/api\.php/, r => r.fulfill({ json: { query: { geosearch: [{ title: 'Pike Place Market' }] } } }));
// Live search should NOT be needed inside an indexed city; Retake looks up direct (CORS-readable) image URLs here.
await ctx.route(/commons\.wikimedia\.org\/w\/api\.php/, r => { const f = new URL(r.request().url()).searchParams.get('titles'); r.fulfill({ json: { query: { pages: f ? { 1: { imageinfo: [{ thumburl: `https://thumb.wikimedia.org/${encodeURIComponent(f)}` }] } } : {} } } }); });
await ctx.route(/thumb\.wikimedia\.org/, r => r.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: placeholder('THEN', 'rgb(200,0,0)') }));
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const swipe = async dir => { const x0 = dir < 0 ? 300 : 90, x1 = dir < 0 ? 90 : 300; await page.dispatchEvent('#stage', 'pointerdown', { clientX: x0, clientY: 400, pointerId: 1 }); await page.dispatchEvent('#stage', 'pointerup', { clientX: x1, clientY: 405, pointerId: 1 }); await page.waitForTimeout(400); };
const year = async () => (await page.textContent('#year')).replace(/\s+/g, '');

// ---- normal mode (GPS spoofed by the browser) ----
await page.goto(base); await page.waitForSelector('#demos .pill');
await page.click('#start'); await page.waitForTimeout(1500);
check('place resolved', (await page.textContent('#place .name')) === 'Pike Place Market');
check('uses the Seattle index, not live API', (await page.textContent('#caption')).includes('Seattle index'), await page.textContent('#caption'));
const ticks = await page.$$eval('.tick:not(.now)', t => t.length);
check('6 photos within 400 m (Space Needle excluded)', ticks === 6, `got ${ticks}`);
await swipe(-1); check('swipe left → newest (2024)', (await year()) === '2024', await year());
await swipe(-1); await swipe(-1); await swipe(-1); await swipe(-1); await swipe(-1);
check('5 more swipes → oldest (circa 1912)', (await year()) === 'circa1912', await year());
await swipe(-1); check('clamps at oldest', (await year()) === 'circa1912');
await page.click('#vintage'); await page.waitForTimeout(300);
check('vintage filter → 4 photos (≤1996)', (await page.$$eval('.tick:not(.now)', t => t.length)) === 4);
await page.click('#vintage');
await page.click('.pill[data-r="3000"]'); await page.waitForTimeout(800);
check('3 km radius → 8 photos (Space Needle included)', (await page.$$eval('.tick:not(.now)', t => t.length)) === 8);
await swipe(-1); check('caption links to Commons', (await page.$('#caption a')) !== null);
await page.screenshot({ path: path.join(root, 'test/last-normal.png') });

// ---- retake (fake camera) ----
const shotColors = () => page.evaluate(async () => { // centre of each half of the comparison
  const i = document.getElementById('rtOut'); await i.decode();
  const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight;
  const g = c.getContext('2d'); g.drawImage(i, 0, 0);
  return { w: c.width, h: c.height, then: [...g.getImageData(400, 300, 1, 1).data], now: [...g.getImageData(1208, 300, 1, 1).data] };
});
const isThen = c => c[0] > 180 && c[1] < 30 && c[2] < 30;
await page.click('#retakeBtn'); await page.waitForSelector('#retake:not([hidden])');
await page.waitForFunction(() => document.getElementById('rtCam').videoWidth > 0);
await page.fill('#rtFade', '30');
check('retake: slider sets overlay opacity', (await page.$eval('#rtGhost', e => e.style.opacity)) === '0.3');
await page.screenshot({ path: path.join(root, 'test/last-retake-aim.png') });
await page.click('#rtShoot'); await page.waitForSelector('#rtOut:not([hidden])');
const shot = await shotColors();
check('retake: old photo left, camera right', shot.w === 1608 && isThen(shot.then) && !isThen(shot.now), JSON.stringify(shot));
await page.screenshot({ path: path.join(root, 'test/last-retake.png') });
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#rtSave')]);
check('retake: Save downloads a jpg', /^rewind-pike-place-market-\d{4}\.jpg$/.test(dl.suggestedFilename()), dl.suggestedFilename());
await page.click('#rtAgain'); check('retake: try again returns to aiming', await page.isVisible('#rtShoot'));
const before = await year(); await page.keyboard.press('ArrowLeft'); check('retake: arrow keys leave the timeline alone', (await year()) === before);
await page.keyboard.press('Escape'); check('retake: Escape closes', !(await page.isVisible('#retake')));

// ---- test mode (not at the place; sample picture as the "now" view) ----
await page.goto(base); await page.waitForSelector('#testSpot option', { state: 'attached' });
await page.fill('#testCity', 'agr'); check('city search lists Agra', (await page.$$eval('#cityList option', o => o.map(x => x.value))).some(v => v.startsWith('Agra,')));
await page.fill('#testCity', 'vara'); check('city search puts the better-known city first', (await page.$eval('#cityList option', o => o.value)).startsWith('Varanasi'));
await page.fill('#testCity', 'Agra'); await page.dispatchEvent('#testCity', 'change');
check('picking a city lists its spots', (await page.textContent('#testSpot')).includes('Taj Mahal'));
await page.fill('#testCity', 'seattle'); await page.dispatchEvent('#testCity', 'change');
await page.selectOption('#testSpot', { index: 1 }); // Space Needle
await page.click('#testNewest'); await page.waitForTimeout(1200);
check('test mode: place is Space Needle', (await page.textContent('#place .name')) === 'Space Needle');
check('test mode: simulated view shown', (await page.textContent('#caption')).includes('simulated view (1999 archive photo)'), await page.textContent('#caption'));
check('test mode: newest photo removed from timeline', (await page.$$eval('.tick:not(.now)', t => t.length)) === 1);
check('test mode: #nowImg visible', await page.$eval('#nowImg', e => e.classList.contains('show')));
await swipe(-1); check('test mode swipe → 1962', (await year()) === '1962', await year());
await page.screenshot({ path: path.join(root, 'test/last-testmode.png') });
await page.click('#retakeBtn'); await page.waitForSelector('#retake:not([hidden])'); await page.click('#rtShoot');
await page.waitForSelector('#rtOut:not([hidden])'); check('test mode: retake works without a camera', isThen((await shotColors()).now));

// ---- phone cache (service worker; the app itself only registers it on https) ----
{
  let hits = 0, broken = false;
  const c2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await c2.route(/\/data\/seattle\.json$/, async r => r.fulfill({ contentType: 'application/json', body: await readFile(path.join(root, 'test/fixtures/seattle-sample.json')) }));
  await c2.route(/wikimedia\.org\/|wikipedia\.org\//, r => {
    if (!/Special:Redirect/.test(decodeURIComponent(r.request().url()))) return r.fulfill({ json: { query: { pages: {} } } });
    hits++; return broken ? r.fulfill({ status: 429, contentType: 'text/plain', body: 'slow down' }) : r.fulfill({ contentType: 'image/svg+xml', body: placeholder('cached') });
  });
  const p2 = await c2.newPage();
  const saved = () => p2.evaluate(async () => (await (await caches.open('rewind-photos-v1')).keys()).map(k => decodeURIComponent(k.url)));
  const open = async () => { await p2.reload(); await p2.click('#demos .pill'); await p2.waitForFunction(() => document.querySelectorAll('.tick').length === 7); };
  await p2.goto(base);
  await p2.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(r => { navigator.serviceWorker.oncontrollerchange = r; }); });
  await open(); await p2.keyboard.press('ArrowLeft'); await p2.waitForSelector('.layer.old.show'); await p2.waitForTimeout(500);
  const n = (await saved()).length; check('cache: viewed photos are saved', n > 0 && hits > 0, `${n} saved`);
  const h = hits; await p2.setViewportSize({ width: 844, height: 390 }); await c2.setOffline(true); broken = true;
  await open(); await p2.keyboard.press('ArrowLeft'); await p2.waitForSelector('.layer.old.show');
  check('cache: works offline, rotated', hits === h, `${hits - h} network requests`);
  await c2.setOffline(false);
  await p2.evaluate(() => caches.delete('rewind-photos-v1')); await open();
  await p2.keyboard.press('ArrowLeft'); await p2.waitForFunction(() => /Could not load/.test(document.getElementById('toast').textContent)); await p2.waitForTimeout(300);
  check('cache: a failed photo is not kept', !(await saved()).some(u => u.includes('2024')));
  await p2.evaluate(async () => { const c = await caches.open('rewind-photos-v1'); for (let i = 0; i < 120; i++) await c.put(`https://x.test/${i}`, new Response('x')); });
  broken = false; await open(); await p2.keyboard.press('ArrowLeft'); await p2.waitForSelector('.layer.old.show'); await p2.waitForTimeout(500);
  const left = await saved(); check('cache: capped at 100, newest kept', left.length === 100 && left.some(u => u.includes('2024')), `${left.length}`);
  await c2.close();
}

check('no console errors', errors.length === 0, errors.join(' | '));
await browser.close(); server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);

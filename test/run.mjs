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
const placeholder = label => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="100%" height="100%" fill="hsl(${(label.length * 37) % 360} 40% 35%)"/><text x="50%" y="50%" font-size="60" fill="#fff" text-anchor="middle" font-family="sans-serif">${label.replace(/[<&]/g, '')}</text></svg>`;

let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, geolocation: { latitude: 47.6097, longitude: -122.3422 }, permissions: ['geolocation'] });
await ctx.route(/\/data\/seattle\.json$/, async r => r.fulfill({ contentType: 'application/json', body: await readFile(path.join(root, 'test/fixtures/seattle-sample.json')) }));
await ctx.route(/commons\.wikimedia\.org\/w\/index\.php\?title=Special:Redirect/, r => { const m = decodeURIComponent(r.request().url()).match(/file\/(.+?)&/); r.fulfill({ contentType: 'image/svg+xml', body: placeholder(m ? m[1].replace(/ sample\.jpg$/, '') : '?') }); });
await ctx.route(/en\.wikipedia\.org\/w\/api\.php/, r => r.fulfill({ json: { query: { geosearch: [{ title: 'Pike Place Market' }] } } }));
await ctx.route(/commons\.wikimedia\.org\/w\/api\.php/, r => r.fulfill({ json: { query: { pages: {} } } })); // live API should NOT be needed inside an indexed city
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

// ---- test mode (not at the place; sample picture as the "now" view) ----
await page.goto(base); await page.waitForSelector('#testSpot option', { state: 'attached' });
await page.selectOption('#testSpot', { index: 1 }); // Space Needle
await page.click('#testNewest'); await page.waitForTimeout(1200);
check('test mode: place is Space Needle', (await page.textContent('#place .name')) === 'Space Needle');
check('test mode: simulated view shown', (await page.textContent('#caption')).includes('simulated view (1999 archive photo)'), await page.textContent('#caption'));
check('test mode: newest photo removed from timeline', (await page.$$eval('.tick:not(.now)', t => t.length)) === 1);
check('test mode: #nowImg visible', await page.$eval('#nowImg', e => e.classList.contains('show')));
await swipe(-1); check('test mode swipe → 1962', (await year()) === '1962', await year());
await page.screenshot({ path: path.join(root, 'test/last-testmode.png') });

check('no console errors', errors.length === 0, errors.join(' | '));
await browser.close(); server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);

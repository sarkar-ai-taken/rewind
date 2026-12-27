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
  try {
    let f = path.resolve(root, '.' + decodeURIComponent(req.url.split('?')[0])); if (req.url.split('?')[0].endsWith('/')) f = path.join(f, 'index.html');
    if (!f.startsWith(root + path.sep)) throw new Error('outside the project');
    const b = await readFile(f); res.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' }); res.end(b); }
  catch { res.writeHead(404); res.end('nope'); }
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const port = server.address().port, base = `http://127.0.0.1:${port}/`;
const placeholder = (label, fill) => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="100%" height="100%" fill="${fill || `hsl(${(label.length * 37) % 360} 40% 35%)`}"/><text x="50%" y="50%" font-size="60" fill="#fff" text-anchor="middle" font-family="sans-serif">${label.replace(/[<&]/g, '')}</text></svg>`;

let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };

const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }); // fake camera: green test pattern
// No test may reach the other archives; a test that wants them adds its own route on top.
const newContext = browser.newContext.bind(browser);
browser.newContext = async o => {
  const c = await newContext(o);
  await c.route(/pastvu\.com\//, r => r.fulfill({ json: { result: { photos: [] } } }));
  await c.route(/panoramax\.xyz\//, r => r.fulfill({ json: { features: [] } }));
  return c;
};
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, geolocation: { latitude: 47.6097, longitude: -122.3422 }, permissions: ['geolocation', 'camera'] });
await ctx.route(/\/data\/seattle\.json$/, async r => r.fulfill({ contentType: 'application/json', body: await readFile(path.join(root, 'test/fixtures/seattle-sample.json')) }));
await ctx.route(/commons\.wikimedia\.org\/w\/index\.php\?title=Special:Redirect/, r => { const m = decodeURIComponent(r.request().url()).match(/file\/(.+?)&/); r.fulfill({ contentType: 'image/svg+xml', body: placeholder(m ? m[1].replace(/ sample\.jpg$/, '') : '?') }); });
await ctx.route(/en\.wikipedia\.org\/w\/api\.php/, r => r.fulfill({ json: { query: { geosearch: [{ title: 'Le Panier' }] } } })); // the nearest article is a bakery
// Live search should NOT be needed inside an indexed city; Retake looks up direct (CORS-readable) image URLs here.
await ctx.route(/commons\.wikimedia\.org\/w\/api\.php/, r => { const f = new URL(r.request().url()).searchParams.get('titles'); r.fulfill({ json: { query: { pages: f ? { 1: { imageinfo: [{ thumburl: `https://thumb.wikimedia.org/${encodeURIComponent(f)}` }] } } : {} } } }); });
await ctx.route(/thumb\.wikimedia\.org/, r => r.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: placeholder('THEN', 'rgb(200,0,0)') }));
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
const swipe = async dir => { const x0 = dir < 0 ? 300 : 90, x1 = dir < 0 ? 90 : 300; await page.dispatchEvent('#stage', 'pointerdown', { clientX: x0, clientY: 400, pointerId: 1 }); await page.dispatchEvent('#stage', 'pointerup', { clientX: x1, clientY: 405, pointerId: 1 }); await page.waitForTimeout(400); };
const year = async () => (await page.textContent('#year')).replace(/\s+/g, '');

// ---- normal mode (GPS spoofed by the browser) ----
await page.goto(base); await page.waitForSelector('#demos .pill');
// Welcome timeline uses the local index or the live archive, without camera access.
await page.waitForFunction(() => document.querySelector('#coverPlace').textContent === 'Seattle, WA');
check('nearby index selects 4 years without opening camera', await page.locator('.skyline').count()===4 &&
  await page.$eval('#cam',el=>!el.srcObject));
const welcome = await browser.newContext({geolocation:{latitude:48.8584,longitude:2.2945},permissions:['geolocation'],reducedMotion:'reduce'});
const paris = await welcome.newPage();
let previewCoord;
await paris.route(/commons\.wikimedia\.org\/w\/api/, r=>{
  previewCoord=new URL(r.request().url()).searchParams.get('ggscoord');
  const pages=[1900,1900,1950,2020].map((y,i)=>({
    title:'File:Paris '+i+'.jpg',coordinates:[{lat:48.86,lon:2.29}],
    imageinfo:[{mime:'image/jpeg',thumburl:'https://thumb.wikimedia.org/'+i+'.jpg',
      descriptionurl:'https://commons.wikimedia.org/wiki/File:Paris'+i,
      extmetadata:{DateTimeOriginal:{value:String(y)},Artist:{value:'Paris archive<img src=x onerror="window.injected=1">'},LicenseShortName:{value:'CC BY 4.0'}}}]
  }));
  return r.fulfill({json:{query:{pages}}});
});
await paris.route(/thumb\.wikimedia\.org/, r=>r.fulfill({contentType:'image/svg+xml',body:placeholder('Paris')}));
await paris.goto(base);
await paris.waitForFunction(()=>document.querySelector('#coverPlace').textContent==='Paris, FR');
check('live preview uses rounded location and distinct years',previewCoord==='48.86|2.29' &&
  await paris.locator('.skyline').count()===3 && await paris.textContent('#coverYear')==='1900');
check('live cover credits and reduced motion',await paris.textContent('#coverLicense')==='CC BY 4.0' &&
  await paris.textContent('#coverCredit')==='Paris archive ↗' && await paris.textContent('#coverToggle')==='Play timeline');
check('markup in live metadata does not run',await paris.evaluate(()=>!window.injected));
await welcome.clearPermissions();
await paris.addInitScript(()=>{
  window.locationCalls=0;
  navigator.geolocation.getCurrentPosition=(_,reject)=>{ window.locationCalls++; reject({code:1}); };
});
await paris.reload();
await paris.waitForSelector('#demos button');
await paris.waitForTimeout(250);
check('no permission prompt on first visit',await paris.evaluate(()=>window.locationCalls===0));
await paris.click('#nearMe');
check('denied location keeps bundled timeline',await paris.evaluate(()=>window.locationCalls===1) &&
  (await paris.textContent('#coverPlace')).includes('QUEEN ANNE'));
await welcome.close();

await page.screenshot({path:path.join(root,'test/last-home.png')});
for (const [where, latitude, longitude, want] of [['away from landmarks', 47.6155, -122.3210, 'Seattle, WA'], ['in a small Indian town', 27.7028, 81.9343, 'Bhinga, Uttar Pradesh'], ['outside every city', 0, -30, 'Le Panier']]) {
  const c = await browser.newContext({ geolocation: { latitude, longitude }, permissions: ['geolocation'] });
  await c.route(/wiki(pedia|media)\.org\//, r => r.fulfill({ json: { query: { geosearch: [{ title: 'Le Panier' }], pages: {} } } }));
  const p = await c.newPage(); await p.goto(base); await p.waitForSelector('#demos .pill'); await p.click('#start');
  const got = await p.waitForFunction(() => { const t = document.querySelector('#place .name').textContent; return t !== 'Locating…' && t; }).then(h => h.jsonValue());
  check(`place name ${where}`, got === want, got); await c.close();
}
{ // Live mode: 50 photos first, then up to 200, landmark matches, and (once allowed) the other archives.
  const c = await browser.newContext({ geolocation: { latitude: 27.17512, longitude: 78.04213 }, permissions: ['geolocation'], serviceWorkers: 'block' });
  const file = (id, year, geo, stamp) => ({ pageid: id, title: `File:Photo ${id}.jpg`, ...(geo ? { coordinates: [{ lat: 27.1751, lon: 78.0421 }] } : {}),
    imageinfo: [{ mime: 'image/jpeg', timestamp: '2020-01-01T00:00:00Z', thumburl: `https://thumb.wikimedia.org/${id}.jpg`, descriptionurl: `https://commons.wikimedia.org/wiki/File:Photo_${id}.jpg`, extmetadata: stamp ? {} : { DateTimeOriginal: { value: String(year) } } }] });
  const pagesOf = list => ({ batchcomplete: '', query: { pages: Object.fromEntries(list.map(p => [p.pageid, p])) } });
  const searches = [], sent = []; let busy = true, release; const held = new Promise(r => { release = r; });
  await c.route(/wikimedia\.org\/w\/api\.php/, async r => {
    const q = new URL(r.request().url()).searchParams;
    if (q.get('generator') === 'geosearch') return r.fulfill({ json: pagesOf(Array.from({ length: 50 }, (_, i) => file(i + 1, 2000 + i % 10, true))) });
    if (q.get('list') === 'geosearch') { await held; return r.fulfill({ json: { query: { geosearch: Array.from({ length: +q.get('gslimit') }, (_, i) => ({ pageid: i + 1 })) } } }); }
    if (q.get('pageids')) return r.fulfill({ json: pagesOf(q.get('pageids').split('|').map(id => file(+id, 1980 + id % 10, true))) });
    if (busy) { busy = false; return r.fulfill({ json: { error: { code: 'cirrussearch-too-busy-error' } } }); }
    searches.push(q.get('gsrsearch')); // 901: old scan · 1: already shown · 902: only has an upload date
    return r.fulfill({ json: pagesOf([file(901, 1895), file(1, 2000), file(902, 0, false, true)]) });
  });
  await c.route(/thumb\.wikimedia\.org|img\.pastvu\.com|pano\.test/, r => r.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: placeholder('Taj') }));
  await c.route(/api\.pastvu\.com/, r => { const p = JSON.parse(new URL(r.request().url()).searchParams.get('params')); sent.push(p.geo.join()); return r.fulfill({ json: { result: { photos: [{ cid: 7, file: 'a/b.jpg', title: 'Taj from the river', geo: [27.176, 78.042], year: 1870 }] } } }); });
  await c.route(/api\.panoramax\.xyz/, r => { sent.push(new URL(r.request().url()).searchParams.get('place_position'));
    const f = (id, drive) => ({ id, collection: drive, geometry: { coordinates: [78.042, 27.175] }, properties: { datetime: '2031-05-01T00:00:00Z', license: 'CC-BY-SA-4.0' }, providers: [{ name: 'Mapper', roles: ['producer'] }], assets: { sd: { href: `https://pano.test/${id}.jpg` } } });
    return r.fulfill({ json: { features: [f('p1', 'd1'), f('p2', 'd1')] } }); });
  const p = await c.newPage(), ticks = n => p.waitForFunction(n => document.querySelectorAll('.tick:not(.now)').length === n, n, { timeout: 20000 });
  await p.goto(base); await p.waitForSelector('#demos .pill'); await p.click('#start'); await ticks(50);
  await p.keyboard.press('ArrowLeft'); const shown = await p.textContent('#caption');
  release(); await ticks(201);
  check('photos from the same year are stacked, not hidden', await p.$$eval('.tick:not(.now)', t => new Set(t.map(e => e.style.left + e.style.getPropertyValue('--dy'))).size > 2 * new Set(t.map(e => e.style.left)).size));
  check('live mode grows from 50 to 200 photos, plus one matched by name after a busy reply', true);
  check('the photo on screen stays put while others load', await p.textContent('#caption') === shown);
  check('landmark search names the place and city, old photos first', searches.length === 2 && searches.every(q => q.startsWith('"Taj Mahal" Agra ')) && /1890s/.test(searches[0]), searches[1]);
  await p.keyboard.press('Home'); await p.keyboard.press('ArrowRight');
  check('a name match says its location is approximate', /1895/.test(await p.textContent('#year')) && /location approximate/.test(await p.textContent('#caption')));
  check('GPS position is not sent to other archives without asking', sent.length === 0 && await p.isVisible('#askArchives'));
  await p.click('#askArchives'); await p.click('#archivesYes'); await ticks(203);
  check('after agreeing, only a rounded position is sent', sent.length === 2 && sent.includes('27.175,78.042') && sent.includes('78.042,27.175'), sent.join(' | '));
  await p.keyboard.press('Home'); await p.keyboard.press('ArrowRight');
  check('PastVu photo links to its page and offers no Retake', await p.getAttribute('#caption a', 'href') === 'https://pastvu.com/p/7' && /PastVu/.test(await p.textContent('#caption a')) && !await p.isVisible('#retakeBtn'));
  await p.keyboard.press('Home'); await p.keyboard.press('ArrowLeft');
  check('Panoramax photo is credited, one per drive', /Panoramax.*Mapper.*CC-BY-SA-4\.0/.test(await p.textContent('#caption')) && await p.isVisible('#retakeBtn'));
  await p.click('#filters'); await p.click('#archives'); await ticks(201);
  check('turning the archives off removes their photos', await p.evaluate(() => localStorage.getItem('rewind.archives.v1')) === 'off' && !await p.isVisible('#askArchives'));
  await c.close();
}
{ // A slow photo: the previous one stays up until it arrives. A failed one must not keep it.
  const c = await browser.newContext({ serviceWorkers: 'block' });
  await c.route(/\/data\/seattle\.json$/, async r => r.fulfill({ contentType: 'application/json', body: await readFile(path.join(root, 'test/fixtures/seattle-sample.json')) }));
  let release; const slow = new Promise(r => { release = r; });
  await c.route(/wiki(pedia|media)\.org\//, async r => {
    const u = decodeURIComponent(r.request().url());
    if (!/Special:Redirect/.test(u)) return r.fulfill({ json: { query: { pages: {} } } });
    if (/1919/.test(u)) await slow;
    return /1912/.test(u) ? r.abort() : r.fulfill({ contentType: 'image/svg+xml', body: placeholder('P') });
  });
  const p = await c.newPage(); await p.goto(base); await p.click('#demos .pill'); await p.waitForFunction(() => document.querySelectorAll('.tick').length === 7);
  const visible = () => p.$$eval('.layer.old.show', els => els.filter(e => e.naturalWidth && e.style.opacity === '1').map(e => decodeURIComponent(e.src).match(/(\d{4}) sample/)[1]).join());
  for (let i = 0; i < 4; i++) { await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(250); }
  const last = await visible();
  await p.mouse.move(700, 200); await p.mouse.down(); await p.mouse.move(600, 200, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(500);
  const waiting = [await p.textContent('#year'), await visible()];
  check('the last photo stays up while the next one loads', last !== '' && waiting[0] === '1919' && waiting[1] === last, `${waiting.join(' shows ')}`);
  release(); await p.waitForFunction(() => [...document.querySelectorAll('.layer.old.show')].some(e => /1919/.test(e.src)));
  check('the next photo replaces it once loaded', await visible() === '1919', await visible());
  await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(400);
  check('a photo that fails does not leave another in its place', /1912/.test(await p.textContent('#year')) && await visible() === '', await visible());
  await p.keyboard.press('Home'); await p.waitForTimeout(100);
  check('Now shows the camera, not a held photo', await p.locator('.layer.old.show').count() === 0);
  await c.close();
}
{ // A contributed city index must not be able to inject markup.
  const c = await browser.newContext({ geolocation: { latitude: 47.6097, longitude: -122.3422 }, permissions: ['geolocation'], serviceWorkers: 'block' });
  const bad = '<img src=x onerror="window.injected=1">';
  await c.route(/wiki(pedia|media)\.org\//, r => r.fulfill({ contentType: 'image/svg+xml', body: placeholder('X') }));
  await c.route(/\/data\/seattle\.json$/, r => r.fulfill({ json: { built: bad, photos: [[`${bad}.jpg`, `1950${bad}`, 0, 47.6097, -122.3422, bad, bad, bad, 800, 600]] } }));
  const p = await c.newPage(); await p.goto(base); await p.waitForSelector('#demos .pill'); await p.click('#start');
  await p.waitForSelector('.tick:not(.now)'); await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => document.querySelector('#year').textContent.includes('1950')); await p.waitForTimeout(300);
  check('markup in a city index does not run', await p.evaluate(() => !window.injected && !document.querySelector('#year img, #caption img')));
  await c.close();
}
await page.click('#start'); await page.waitForTimeout(1500);
check('place is named after the landmark, not the nearest article', (await page.textContent('#place .name')) === 'Pike Place Market');
check('uses the Seattle index, not live API', (await page.textContent('#caption')).includes('Seattle index'), await page.textContent('#caption'));
const ticks = await page.$$eval('.tick:not(.now)', t => t.length);
check('6 photos within 400 m (Space Needle excluded)', ticks === 6, `got ${ticks}`);
const flick = async () => {
  await page.mouse.move(350, 300);
  await page.mouse.down();
  await page.mouse.move(40, 300, {steps: 4});
  await page.mouse.up();
};
await flick();
await page.waitForTimeout(600);
check('flick travels beyond one photo', await page.locator('.tick.cur').evaluate(b=>+b.dataset.i>0));
await page.touchscreen.tap(200,300);
await page.waitForTimeout(240);
const stopped = await year();
await page.waitForTimeout(550);
check('tap stops momentum', stopped === await year());
await page.keyboard.press('Home');
await page.mouse.move(180,300); await page.mouse.down(); await page.mouse.move(120,300); await page.mouse.up();
await page.waitForTimeout(350);
check('short fast drag only moves one frame', (await year())==='2024');
await swipe(1); check('swipe right returns to Now',(await year())==='Now');
await swipe(-1); check('swipe left → newest (2024)', (await year()) === '2024', await year());
await swipe(-1); await swipe(-1); await swipe(-1); await swipe(-1); await swipe(-1);
check('5 more swipes → oldest (circa 1912)', (await year()) === 'circa1912', await year());
await swipe(-1); check('loops back to Now', (await year()) === 'Now');
await page.click('#filters');
await page.click('#vintage'); await page.waitForTimeout(300);
check('vintage filter → 4 photos (≤1996)', (await page.$$eval('.tick:not(.now)', t => t.length)) === 4);
await page.click('#vintage');
await page.click('.pill[data-r="3000"]'); await page.click('#filters'); await page.waitForTimeout(800);
check('3 km radius → 8 photos (Space Needle included)', (await page.$$eval('.tick:not(.now)', t => t.length)) === 8);
await swipe(-1); check('caption links to Commons', (await page.$('#caption a')) !== null);
check('timeline is above the photo', await page.locator('.tick.cur').evaluate(el=>{
  const r=el.getBoundingClientRect();
  return el===document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
}));
{
  const dots = await page.$$eval('.tick:not(.now)', t => t.map(e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
  check('timeline runs from oldest on the left to newest on the right', dots.every((d, i) => !i || d[0] <= dots[i - 1][0]) && dots.at(-1)[0] < dots[0][0]);
  await page.mouse.click(dots.at(-1)[0] + 8, dots.at(-1)[1] + 10);
  check('a tap near a dot picks it', await year() === 'circa1912', await year());
}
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

await page.click('#home');
check('home releases the camera', await page.$eval('#cam', el=>!el.srcObject));
await page.route(/en\.wikipedia\.org\/w\/api\.php/, r=>r.fulfill({json:{query:{pages:{
  1:{title:'Pike Place Market',coordinates:[{lat:47.6097,lon:-122.3422}]}
}}}}));
// Simulate a user granting motion sensor access before dispatching a heading.
await page.evaluate(()=>{
  if (window.DeviceOrientationEvent) Object.defineProperty(DeviceOrientationEvent,'requestPermission',
    {configurable:true,value:async ()=>'granted'});
});
await page.fill('#q','Pike Place Market');
await page.press('#q','Enter');
await page.waitForSelector('#sheet.hide', {state:'attached'});
await page.waitForSelector('.tick:not(.now)');
check('place search resolves the indexed archive', await page.textContent('#place .name')==='Pike Place Market');
await page.evaluate(()=>window.dispatchEvent(Object.assign(new Event(
  'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute':'deviceorientation'
), {webkitCompassHeading:45-(screen.orientation?.angle ?? 0)})));
await page.click('#filters');
await page.click('#aim');
const aimed = await page.locator('.tick:not(.now)').count();
check('Aim filters the archive by compass heading',aimed>0 && aimed<8, JSON.stringify([aimed,await page.locator('#needle').getAttribute('style'),await page.locator('#toast').textContent()]));
await page.click('#aim');
await page.click('#filters');
await page.locator('.tick:not(.now)').first().click();
await page.waitForSelector('.layer.old.show');
await page.touchscreen.tap(180,300);
check('a tap leaves the photo in place',await page.locator('.layer.old.show').count()>0 && await year()==='2024');

// ---- test mode (not at the place; sample picture as the "now" view) ----
await page.goto(base); await page.waitForSelector('#testSpot option', { state: 'attached' });
await page.click('#testbox summary');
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
  const obsolete = ['rewind-shell-v5', 'rewind-data-v0', 'rewind-photos-v0'];
  const keep = ['other-app-v1', 'rewind-custom-v1', 'rewind-shell-v5-beta',
    'rewind-shell-v999', 'rewind-data-v1', 'rewind-photos-v1'];
  await p2.evaluate(names => Promise.all(names.map(async name => {
    const cache = await caches.open(name);
    await cache.put('/sentinel', new Response('preserved'));
  })), [...obsolete, ...keep]);
  await p2.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(r => { navigator.serviceWorker.oncontrollerchange = r; }); });
  const remaining = await p2.evaluate(() => caches.keys());
  check('cache: obsolete Rewind versions removed', obsolete.every(k => !remaining.includes(k)));
  check('cache: unrelated, current and future caches retain their contents',
    await p2.evaluate(async names => (await Promise.all(names.map(async name =>
      (await caches.match('/sentinel', {cacheName:name}))?.text()))).every(v => v === 'preserved'), keep));
  await p2.evaluate(async () => (await caches.open('rewind-photos-v1')).delete('/sentinel'));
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

// Exercise the local relay UI against mock endpoints. No live GitHub writes.
const contactPage=await ctx.newPage();
const submitted=[];
let saveOK=false;
await contactPage.route(base,async r=>{
  const html=await readFile(path.join(root,'index.html'),'utf8');
  await r.fulfill({contentType:'text/html',body:html.replace("location.origin === 'http://127.0.0.1:8790'","true")});
});
await contactPage.route(base+'search',r=>{ submitted.push(r.request().postDataJSON());return r.fulfill({status:204}) });
await contactPage.route(base+'email',r=>{ submitted.push(r.request().postDataJSON());return r.fulfill({status:saveOK?204:503}) });
await contactPage.route(/en\.wikipedia\.org\/w\/api/,r=>r.fulfill({json:{query:{pages:{
  1:{title:'Pike Place Market',coordinates:[{lat:47.6097,lon:-122.3422}]}
}}}}));
async function typedSearch() {
  await contactPage.goto(base);
  await contactPage.waitForSelector('#demos button');
  await contactPage.fill('#q','Pike Place');
  await contactPage.press('#q','Enter');
  await contactPage.waitForSelector('.tick:not(.now)');
}
await typedSearch();
await contactPage.click('#skipContact');
await typedSearch();
check('Skip suppresses future prompts',!await contactPage.isVisible('#contact'));
check('typed search records only query, outcome and count',JSON.stringify(submitted[0])===JSON.stringify({query:'Pike Place',outcome:'found',photoCount:6}));
await contactPage.evaluate(()=>localStorage.removeItem('rewind.contact.v1'));
await typedSearch();
await contactPage.fill('#address','test@example.org');
await contactPage.click('#saveContact');
await contactPage.waitForSelector('#contactStatus:not(:empty)');
check('failed contact save remains retryable',await contactPage.isVisible('#contact') && !await contactPage.evaluate(()=>localStorage.getItem('rewind.contact.v1')));
saveOK=true;
await contactPage.click('#saveContact');
await contactPage.waitForSelector('#contact',{state:'hidden'});
check('contact payload excludes search',JSON.stringify(submitted.at(-1))===JSON.stringify({email:'test@example.org'}));
await typedSearch();
check('Save remembers only the decision',!await contactPage.isVisible('#contact') && await contactPage.evaluate(()=>localStorage.getItem('rewind.contact.v1')==='saved'));
await contactPage.close();

check('no console errors', errors.length === 0, errors.join(' | '));
await browser.close(); server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);

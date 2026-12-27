#!/usr/bin/env node
// Rewind — city index harvester.
//
//   node scripts/harvest.mjs seattle            # → data/seattle.json
//   node scripts/harvest.mjs seattle --min-year 1850 --max-recent 40
//
// Reads the city's bbox from data/cities.json, walks it with adaptive tiles
// (a tile that hits Commons' 500-result cap is split in four), then fetches
// date / description / license for every file in batches of 50, and writes a
// compact JSON index the app can load in one request.
//
// Runs anywhere Node 18+ can reach commons.wikimedia.org. The same logic also
// lives in scripts/harvest.html for running inside a browser.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const slug = args.find(a => !a.startsWith('--'));
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const MIN_YEAR = +opt('--min-year', 1800);
const MAX_RECENT_PER_CELL = +opt('--max-recent', 3); // cap on photos from the last 15 years per ~100 m cell
const UA = 'Rewind/0.2 (https://github.com/sarkar-ai-taken/rewind)';

if (!slug) { console.error('usage: node scripts/harvest.mjs <city-slug> [--min-year Y] [--max-recent N]'); process.exit(1); }
const reg = JSON.parse(await readFile(path.join(root, 'data/cities.json'), 'utf8'));
const city = reg.cities.find(c => c.slug === slug);
if (!city) { console.error(`unknown city "${slug}" — add it to data/cities.json`); process.exit(1); }
const [S, W, N, E] = city.bbox;

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Commons rate-limits bursts: space requests out, and on 429 / 5xx / network errors
// wait for Retry-After or a growing delay (30 s, 60 s, …), whichever is longer.
const GAP_MS = 1500; let lastReq = 0;
async function request(params, tries = 8) {
  const u = new URL('https://commons.wikimedia.org/w/api.php');
  for (const [k, v] of Object.entries({ format: 'json', ...params })) u.searchParams.set(k, v);
  let why = '', retryAfter = 0;
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(1000 * Math.max(retryAfter, 30 * i));
    await sleep(Math.max(0, lastReq + GAP_MS - Date.now())); lastReq = Date.now();
    retryAfter = 0; let r, j;
    try { r = await fetch(u, { headers: { 'User-Agent': UA } }); if (r.ok) j = await r.json(); } catch (e) { why = String(e); continue; }
    if (!r.ok) {
      why = `HTTP ${r.status}`; if (r.status !== 429 && r.status < 500) throw new Error(why);
      retryAfter = +r.headers.get('retry-after') || 0; continue;
    }
    if (!j.error) return j;
    why = `API error ${j.error.code}: ${j.error.info}`;
    if (!/^(ratelimited|maxlag|readonly|internal_api_error)/.test(j.error.code)) throw new Error(why);
  }
  throw new Error(`Commons kept refusing after ${tries} tries (${why})`);
}
// Big imageinfo responses are truncated with a `continue` token — follow it and merge.
async function api(params) {
  const j = await request(params);
  for (let c = j.continue; c && params.prop;) {
    const more = await request({ ...params, ...c });
    for (const [id, p] of Object.entries(more.query?.pages || {})) j.query.pages[id] = { ...j.query.pages[id], ...p };
    c = more.continue;
  }
  return j;
}
// Repeat until stable: removing one tag can join the pieces of another.
function stripTags(s) { let prev; do { prev = s; s = s.replace(/<[^>]+>/g, ''); } while (s !== prev); return s; }
const stripHtml = s => stripTags(String(s || '')).replace(/https?:\/\/\S+/g, '').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
function parseYear(meta, ts) {
  const src = stripHtml(meta.DateTimeOriginal?.value) || stripHtml(meta.DateTime?.value) || '';
  const circa = /\b(circa|ca\.?|c\.|about|approx|between)\b/i.test(src) || /\?/.test(src);
  const m = src.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  if (m) return { y: +m[1], c: circa ? 1 : 0 };
  if (ts) return { y: +ts.slice(0, 4), c: 1 };
  return null;
}

// ---- 1. tiles ----
const SKIP = /^File:Mapillary/i; // street-mapping frames, mostly 360° — thousands per city, useless in the timeline
const files = new Map(); let tiles = 0, splits = 0;
async function tile(top, left, bottom, right, depth) {
  const j = await api({ action: 'query', list: 'geosearch', gsbbox: `${top}|${left}|${bottom}|${right}`, gslimit: 500, gsnamespace: 6, gsprop: 'type' });
  const rows = j.query?.geosearch || []; tiles++;
  if (rows.length >= 500 && depth < 7) {
    splits++; const ml = (top + bottom) / 2, mo = (left + right) / 2;
    await tile(top, left, ml, mo, depth + 1); await tile(top, mo, ml, right, depth + 1);
    await tile(ml, left, bottom, mo, depth + 1); await tile(ml, mo, bottom, right, depth + 1); return;
  }
  for (const r of rows) if (!SKIP.test(r.title) && !files.has(r.pageid)) files.set(r.pageid, { id: r.pageid, t: r.title, lat: r.lat, lon: r.lon });
  process.stdout.write(`\r tiles ${tiles} (splits ${splits}) files ${files.size}   `);
}
console.log(`Harvesting ${city.name} bbox S${S} W${W} N${N} E${E}`);
for (let la = N; la > S; la -= 0.03) for (let lo = W; lo < E; lo += 0.04)
  await tile(+la.toFixed(4), +lo.toFixed(4), +Math.max(S, la - 0.03).toFixed(4), +Math.min(E, lo + 0.04).toFixed(4), 0);
console.log(`\n${files.size} geo-tagged files`);

// ---- 2. imageinfo ----
const ids = [...files.keys()];
for (let i = 0; i < ids.length; i += 50) {
  const j = await api({ action: 'query', pageids: ids.slice(i, i + 50).join('|'), prop: 'imageinfo', iiprop: 'extmetadata|timestamp|mime|size', iiextmetadatafilter: 'DateTimeOriginal|DateTime|ImageDescription|Artist|LicenseShortName' });
  for (const p of Object.values(j.query?.pages || {})) {
    const f = files.get(p.pageid), ii = p.imageinfo?.[0]; if (!f || !ii) continue;
    f.mime = ii.mime; f.w = ii.width; f.h = ii.height;
    const m = ii.extmetadata || {}; const y = parseYear(m, ii.timestamp); if (y) { f.y = y.y; f.c = y.c; }
    f.d = stripHtml(m.ImageDescription?.value).slice(0, 120); f.a = stripHtml(m.Artist?.value).slice(0, 40); f.l = stripHtml(m.LicenseShortName?.value).slice(0, 20);
  }
  process.stdout.write(`\r imageinfo ${Math.min(i + 50, ids.length)}/${ids.length}   `);
}

// ---- 3. compact + write ----
const { index, stats } = compact([...files.values()], { minYear: MIN_YEAR, maxRecentPerCell: MAX_RECENT_PER_CELL, city });
await mkdir(path.join(root, 'data'), { recursive: true });
await writeFile(path.join(root, `data/${slug}.json`), JSON.stringify(index));
console.log(`\nwrote data/${slug}.json — ${stats.kept} photos (${stats.dropped} dropped), years ${stats.min}–${stats.max}, ${(JSON.stringify(index).length / 1024 | 0)} KB`);

// Shared with scripts/harvest.html — keep in sync.
export function compact(rows, { minYear, maxRecentPerCell, city }) {
  const now = new Date().getFullYear();
  const cell = new Map(); let dropped = 0;
  const keep = [];
  for (const f of rows.sort((a, b) => (a.y || 9999) - (b.y || 9999))) {
    if (!f.y || f.y < minYear || !/^image\/(jpeg|png|webp|gif|tiff)/.test(f.mime || '')) { dropped++; continue; }
    if (f.y < now - 15) { keep.push(f); continue; }
    const k = `${Math.round(f.lat * 1000)},${Math.round(f.lon * 1000)}`;
    if (cell.has(k)) cell.get(k).push(f); else cell.set(k, [f]);
  }
  // Thin out the flood of recent phone photos: per cell, keep a few spread evenly from oldest to newest.
  for (const c of cell.values()) {
    const n = Math.min(c.length, maxRecentPerCell); dropped += c.length - n;
    for (let i = 0; i < n; i++) keep.push(c[n === 1 ? c.length - 1 : Math.round(i * (c.length - 1) / (n - 1))]);
  }
  // [title-without-"File:", year, circa, lat, lon, description, artist, license, w, h]
  const out = keep.sort((a, b) => a.y - b.y).map(f => [f.t.replace(/^File:/, ''), f.y, f.c || 0, +f.lat.toFixed(5), +f.lon.toFixed(5), f.d || '', f.a || '', f.l || '', f.w || 0, f.h || 0]);
  const ys = out.map(r => r[1]);
  return {
    index: { city: city.slug, name: city.name, bbox: city.bbox, built: new Date().toISOString().slice(0, 10), source: 'Wikimedia Commons', fields: ['title', 'year', 'circa', 'lat', 'lon', 'desc', 'artist', 'license', 'w', 'h'], photos: out },
    stats: { kept: out.length, dropped, min: Math.min(...ys), max: Math.max(...ys) },
  };
}

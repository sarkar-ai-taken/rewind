# Rewind

**Point your phone's camera at a place. Swipe left to see what it looked like through the years.**

Rewind is a single-file web app. It uses your location (and compass, when available) to pull geo-tagged historical photos of the spot you're standing at from [Wikimedia Commons](https://commons.wikimedia.org), lays them over your live camera view, and lets you scrub backward in time with a swipe.

> Status: field-testable prototype. No build step, no backend, no API keys. Installable as a PWA.
> Live: https://sarkar-ai-taken.github.io/rewind/

## How it works

1. **Locate** — `navigator.geolocation` gives lat/lon. (Or type a place name; it's geocoded via Wikipedia article coordinates.)
2. **Fetch** — one call to the Commons API: `generator=geosearch` within a radius (150 m – 3 km) for files in namespace 6, with `imageinfo` + `extmetadata` so each photo comes back with a thumbnail URL and its *date taken*.
3. **Date** — `DateTimeOriginal` is messy ("1912", "circa 1900", "2015-06-12 14:03:22"). A regex pulls the first plausible year; "circa"/"?" is flagged. Falls back to the upload date (also flagged *circa*).
4. **Timeline** — photos are sorted newest → oldest. Index `-1` is *now* (the live camera). Swipe left = older, swipe right = newer. Tap to peek at the live view underneath.
5. **Aim** (optional) — with the compass on, each photo's bearing from you is computed and only photos within ±45° of where the phone is pointing are shown. Works well for landmarks, less so for street scenes (archive photos rarely record their facing direction).

6. **Retake** (optional) — the old photo is overlaid on the camera (slider = opacity) so you can shoot the same view. The comparison image is composed on the device, with the photo's credit and licence in the footer; nothing is uploaded.

The viewer uses vanilla JavaScript, CSS and HTML in `index.html`. The welcome screen previews two to four distinct years within 3 km. It checks for an existing location grant before using GPS automatically. **Near me** requests location without opening the camera. Preview queries round coordinates to two decimal places before contacting Wikimedia. Returning home previews the last explored area when possible. The four bundled Queen Anne views remain available when no local sequence loads. It pauses for reduced motion and when hidden. `sw.js` caches the shell and any city index for offline use.

## City indexes (the ingestion pipeline)

Live API calls are fine for a demo, but in the field they're slow, limited to the 200 nearest photos, and flaky on bad signal. So cities get **pre-built indexes**: one JSON file per city with every geo-tagged, dated Commons photo inside the city's bounding box. The app loads the index for whichever city contains your GPS fix (one request, cached by the service worker) and filters by distance/bearing locally; anywhere un-indexed it falls back to the live API.

```
data/cities.json      registry: slug, name, bbox [S,W,N,E], demo spots, indexed: true/false
data/<slug>.json      the index  { city, bbox, built, photos: [[title, year, circa, lat, lon, desc, artist, license, w, h], …] }
scripts/harvest.mjs   Node harvester   → node scripts/harvest.mjs seattle
scripts/harvest.html  browser harvester (same logic; for machines that can't run Node) → open it, pick a city, Download JSON
```

**Adding a city**

1. Add an entry to `data/cities.json` with a bounding box (any size; big cities just take longer) and a few demo spots.
2. Run the harvester: `node scripts/harvest.mjs <slug>` (can take a while for a big city: requests are spaced 1.5 s apart, and it backs off when Commons rate-limits). It walks the bbox with adaptive tiles — any tile that hits Commons' 500-result cap is split in four — then fetches dates/descriptions in batches of 50.
3. It writes `data/<slug>.json`. Flip `"indexed": true`, commit, push. Done — the app picks it up on next load.

Indexes are rebuilt by re-running the harvester; `built` in the file records when. A GitHub Action could do this monthly for every indexed city (see roadmap).

**How the index is compacted**
- Photos with no parseable year or a non-image MIME are dropped.
- Recent photos (last 15 years) are thinned to at most *N* per ~100 m cell, spread evenly over the years (`--max-recent`, default 3), and Mapillary street-mapping frames are skipped, so a tourist hotspot's 3,000 phone shots don't drown the 1910s.
- Image URLs aren't stored; the app builds them from the filename via `Special:Redirect/file/<name>?width=…`.

| City | Status |
|---|---|
| Seattle | indexed |
| About 5,200 others: Indian cities and towns, and tourist and historic cities worldwide | listed with spots, using live search; run the harvester to index one |

## Running it

The camera, GPS, and compass APIs only work on **HTTPS** (or `localhost`). Opening the file directly (`file://`) will show the UI but none of the sensors.

**On a phone (the real experience)** — host `index.html` on any HTTPS URL. GitHub Pages is the easiest:

```
Settings → Pages → Source: "Deploy from a branch" → main / (root)
```

Then open `https://<user>.github.io/rewind/` on your phone, tap **Start**, allow camera + location, and tap the compass icon (iOS needs an explicit motion-permission tap).

**On a laptop (archive only)** — any static server works:

```bash
npx serve .          # or: python3 -m http.server 8000
```

Open `http://localhost:8000`, pick a demo location (Pike Place Market, Times Square, …) or type a place, and use ← / → to move through time. No camera behind the photos, but the whole timeline flow is testable.

## Controls

| Gesture / key | Action |
|---|---|
| Swipe left / `←` | One photo back in time |
| Swipe right / `→` | One photo forward (back to *now*) |
| Flick left or right | Coast through photos, gradually slowing down. The timeline loops through Now. |
| Tap while moving | Stop at the nearest photo |
| Tap the Rewind logo | Stop the camera and choose another place |
| **Filters** | Show radius, Vintage, Aim and GPS controls |
| Tap a stationary photo | Peek at the live camera for ~1 s |
| Tap the timeline | Jump to the nearest dot. Each dot is a photo; thicker bunches mean more photos from those years |
| **Retake this photo** | Line up the live view with the old photo, shoot, and save or share a then-and-now image |
| `Home` | Back to *now* |
| 150 m / 400 m / 1 km / 3 km | Search radius |
| **Vintage** | Only photos 30+ years old |
| **Aim** | Only photos in the direction you're facing |
| **More archives** | Also search PastVu and Panoramax |
| ⟳ | Re-acquire GPS |

## Data & limits

- **Source:** Wikimedia Commons geo-tagged files. Indexed cities get everything in the bbox; live mode shows the 50 nearest first, then loads up to 200 in the background. Near a known landmark, Rewind also searches Commons by the landmark's name for photos with no coordinates; those are marked *location approximate*. Coverage is deep for landmarks and thin for ordinary streets.
- **Other archives:** [PastVu](https://pastvu.com) (historic photos) and [Panoramax](https://panoramax.fr) (recent street views, 360° images skipped) are searched too. Your own position is only sent to them after you agree, rounded to about 100 m. Turn them off with **Filters → More archives**.
- **PastVu terms:** its [rules](https://docs.pastvu.com/en/rules) allow personal, non-commercial use only. Photos link back to their PastVu page, and Retake is off for them. A commercial version of Rewind would need permission from each rights holder.
- **Dates** are as good as the uploader's metadata. Expect some *circa*.
- **No scene recognition yet.** The app knows *where you are* and *which way you face*, not *what's in frame*. See roadmap.
- **Offline:** the last 100 photos loaded are kept on the phone by `sw.js`, along with the city index, so an indexed place you've already browsed works without signal. Un-indexed places still need a connection for the search.
- Commons API is called anonymously with CORS (`origin=*`); be a good citizen and don't hammer it.

## Roadmap

- [ ] **Scene matching** — embed the live frame (CLIP / DINOv2) and rank archive photos by visual similarity, so pointing at a specific building returns *that* building.
- [ ] **Image alignment** — register the old photo onto the live view (homography from feature matches) for a true in-place cross-fade.
- [ ] **More sources** — Flickr (geo + date, needs key), city archives, Historypin, Library of Congress.
- [ ] **Pinch-to-fade** between now and then.
- [x] City indexes + ingestion pipeline (Seattle first).
- [x] PWA manifest, service worker, add-to-home-screen.
- [ ] GitHub Action that re-harvests every indexed city monthly.
- [ ] Per-city extra sources: Seattle Municipal Archives / Flickr Commons, NYPL, SF Public Library, British Library.

## License

MIT for the code. City data: [GeoNames](https://www.geonames.org) (CC BY 4.0), Wikidata and Wikipedia; see [data/README.md](data/README.md). Photos remain under their own terms (individual Commons and Panoramax licences; personal, non-commercial use for PastVu) — the caption links each one back to its source page.

## Welcome photographs

Resized and cropped from Wikimedia Commons under [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/). These are different vantage points on Queen Anne hill.

- [View from Queen Anne, 1903 (4069120002).gif](https://commons.wikimedia.org/wiki/File:View%20from%20Queen%20Anne%2C%201903%20%284069120002%29.gif) — Seattle Municipal Archives
- [Seattle from Kerry Viewpoint, 1936 (54397583188).jpg](https://commons.wikimedia.org/wiki/File:Seattle%20from%20Kerry%20Viewpoint%2C%201936%20%2854397583188%29.jpg) — Seattle Municipal Archives
- [Seattle skyline and Mount Rainier from Kerry Park, 1992 (51719842636).jpg](https://commons.wikimedia.org/wiki/File:Seattle%20skyline%20and%20Mount%20Rainier%20from%20Kerry%20Park%2C%201992%20%2851719842636%29.jpg) — Seattle Municipal Archives
- [Seattle from Kerry Park (1).jpg](https://commons.wikimedia.org/wiki/File:Seattle%20from%20Kerry%20Park%20%281%29.jpg) — Bala

## Private search logs and optional contacts

The GitHub Pages site does not collect search logs or email addresses. For a local session, start `node worker/local.mjs` with an authenticated GitHub CLI, then open http://127.0.0.1:8790. This loopback-only mode writes real private issues. Other local servers do not collect data.

In local relay mode, each typed place submission records its query (which can itself contain personal information), server UTC time, outcome and unfiltered photo count when available. Automatic GPS, camera, demo and filter actions do not submit logs. Delivery is best effort. After a successful place lookup and archive response, the optional contact form remembers only saved/skipped in localStorage. The email goes into a separate issue. GitHub timestamps and the repository's access and notification settings still apply. Restrict membership, review retention and delete unneeded issues. There is no mailing service.

Run `node worker/test.mjs` for local record validation and `node test/run.mjs` for the browser suite with Playwright installed.

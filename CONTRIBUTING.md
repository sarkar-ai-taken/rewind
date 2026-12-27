# Contributing to Rewind

Bug reports, fixes, new cities and new photo sources are all welcome. For anything large, please open an issue first so we can agree on the approach.

## Run it

There is no build step.

```bash
npx serve .          # or: python3 -m http.server 8000
```

Open the local address and use **Test mode** to try it without a camera or GPS. On a phone, camera and location need HTTPS; a GitHub Pages site on your fork works.

## Test it

```bash
npm i --no-save playwright && npx playwright install chromium
node test/run.mjs
```

Please run this before opening a pull request, and add a check for new behaviour. The same tests run on every pull request and must pass before it can be merged. If you changed the camera, sharing or offline code, say which phone and browser you tried.

## Add or index a city

1. Add an entry to `data/cities.json`: slug, name, bounding box `[south, west, north, east]`, centre and a few spots.
2. To give it a pre-built photo index, run `node scripts/harvest.mjs <slug>`, then set `"indexed": true`.
3. Commit `data/<slug>.json` and `data/cities.json` together.

The harvester waits between requests because Wikimedia Commons is a shared, free service. Please don't shorten the delays or run several copies at once. If you run it from a fork, put your own project's address in the `UA` line of `scripts/harvest.mjs`.

## Security problems

Please report these privately; see [SECURITY.md](SECURITY.md).

## Ground rules

- Keep it dependency-free: vanilla JavaScript, no backend, no API keys.
- Never upload a user's photo or location to a new service without asking them first.
- Keep the author, licence and source link with every archive photo.
- Only add photos you took, or whose licence allows it.

By contributing you agree that your code is released under the [MIT License](LICENSE).

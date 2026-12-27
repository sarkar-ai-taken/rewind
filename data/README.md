# Data

The MIT License covers Rewind's code. The data here comes from other projects and keeps their terms.

| File | Contents | Source |
|---|---|---|
| `cities.json` | City names, bounding boxes, spots | [GeoNames](https://www.geonames.org) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), [Wikidata](https://www.wikidata.org) (CC0), English Wikipedia coordinates, and hand-made entries |
| `<slug>.json` | Titles, dates, coordinates, short descriptions, authors and licences of photos | [Wikimedia Commons](https://commons.wikimedia.org) |

`cities.json` was adapted from those sources: Indian entries are the places GeoNames lists with 15,000 or more people, plus smaller historic towns. Bounding boxes are estimated from population, and a spot named "… centre" means no mapped landmark was found nearby.

No photos are stored in these files. Each photo has its own licence, given in its `license` field; check its Commons page before reusing it. Descriptions are written by Commons contributors and are generally available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

To have a photo removed, ask on Wikimedia Commons; it disappears from Rewind when the city is next harvested. If something needs to go sooner, open an issue.

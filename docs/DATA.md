# Data sources

Every dataset the pipeline loads, where it comes from, and the terms we use it under. Update this file in the same PR that adds or changes a source.

## Vineyard parcels (NE)

|                       |                                                                                                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dataset               | Cadastre viticole, canton NE — minimal geodata model MGDM 151.1 v2.0                                                                                                                          |
| Producer              | SITN / Service de l'agriculture, station viticole (contact: sitn@ne.ch)                                                                                                                       |
| Distributor           | [geodienste.ch — lwb_rebbaukataster](https://www.geodienste.ch/services/lwb_rebbaukataster/info)                                                                                              |
| Service               | WFS 2.0 `https://geodienste.ch/db/lwb_rebbaukataster_v2_0_0/fra`, type `ms:cadastre_viticole`, filtered on `canton = NE`                                                                      |
| CRS                   | EPSG:2056 (LV95)                                                                                                                                                                              |
| Access                | **Registration required** for NE ("Enregistrement requis"); HTTP basic auth. No contract required.                                                                                            |
| Terms                 | "Utilisation libre. Obligation d'indiquer la source." — [SITN contract](https://sitn.ne.ch/geoshop2_media/documents/contrat_sitn.pdf), [geodienste terms](https://geodienste.ch/terms-of-use) |
| Attribution           | **Source : SITN, Service de l'agriculture du canton de Neuchâtel (via geodienste.ch)** — must appear on the map and in the README                                                             |
| Last update at source | 2026-01-08 (update cycle: as needed)                                                                                                                                                          |
| Pipeline step         | `fetch_parcels` → `tools/pipeline/.cache/parcels_ne.geojson`                                                                                                                                  |

Credentials: set `GEODIENSTE_USER` and `GEODIENSTE_PASSWORD` in the repo-root `.env` (gitignored, see `.env.example`). Without NE access the WFS answers 200 with zero features; the step treats that as an error.

### What the data is

- 2835 polygons, about 603 ha, attributes `identificateur`, `date_de_mise_a_jour`, `surface_m2`, `canton` (as of 2026-11-03).
- The cadastre covers parcels **planted with vines or where vines may be planted**, without distinguishing the two. It is not a map of what is actually planted today; see [Vine land use (NE)](#vine-land-use-ne) for `planted_share`.
- `identificateur` is **not unique per polygon**: 183 identifiers have several polygons (one parcel in several pieces). The load step (#9) must group by identifier (e.g. into a MultiPolygon) rather than upsert one row per polygon.

### Sources that did not work (2026-11-03)

- SITN's own WFS (`https://sitn.ne.ch/services/wms?SERVICE=WFS`) lists the official-survey land-cover layers, but `GetFeature` and `DescribeFeatureType` answer **451 Unavailable For Legal Reasons**. Not to be worked around.
- SITN dataset VT02 "Surfaces vignes" (land cover from the official survey) is not in SITN's open WMS/WFS; the official survey on geodienste.ch is "Autorisation requise" for NE.
- opendata.swiss / ASIT have open vineyard cadastres for GE, FR, BE and JU, not NE.
- The federal open dataset `ch.blw.steil_terrassenlagen_rebbau` (OFAG, "Vignobles en pente") covers NE but only steep and terraced vineyards, last updated 2013. Fallback only.

## Vine land use (NE)

|                |                                                                                                                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dataset        | Surfaces d'utilisation agricoles, canton NE — federal model (OFAG), declarations for direct payments                                                                                          |
| Producer       | Service de l'agriculture, Office des paiements directs, canton NE (contact: sitn@ne.ch)                                                                                                       |
| Distributor    | [geodienste.ch — lwb_nutzungsflaechen](https://www.geodienste.ch/services/lwb_nutzungsflaechen/info)                                                                                          |
| Service        | WFS 2.0 `https://geodienste.ch/db/lwb_nutzungsflaechen_v2_0_0/fra`, type `ms:surfaces_d_utilisation`, filtered on `canton = NE` and `code_utilisation IN (701, 717)`                          |
| CRS            | EPSG:2056 (LV95)                                                                                                                                                                              |
| Access         | **Registration required** for NE, same geodienste account as the cadastre                                                                                                                     |
| Terms          | "Utilisation libre. Obligation d'indiquer la source." — [SITN contract](https://sitn.ne.ch/geoshop2_media/documents/contrat_sitn.pdf), [geodienste terms](https://geodienste.ch/terms-of-use) |
| Attribution    | **Source : SITN, Service de l'agriculture du canton de Neuchâtel (via geodienste.ch)** — same line as the cadastre                                                                            |
| Reference year | **2025** (`annee_de_reference`); last update at source 2026-01-12                                                                                                                             |
| Pipeline steps | `fetch_land_use` → `tools/pipeline/.cache/vine_land_use_ne.geojson`; `load_planted_share` → `parcel.planted_share`                                                                            |

### Crop codes

| Code | Use                                                      | NE, 2025          | Kept |
| ---- | -------------------------------------------------------- | ----------------- | ---- |
| 701  | Vignes                                                   | 454 surf., 203 ha | yes  |
| 717  | Surfaces viticoles présentant une biodiversité naturelle | 520 surf., 349 ha | yes  |
| 722  | Pépinières viticoles                                     | 2 surf., 5 ha     | no   |

Each surface is declared under **one** code (`est_superpose` is false for all of them), so a vineyard managed for biodiversity is 717 instead of 701, not both. Both are planted, producing vineyards; 701 alone would miss more than half of them. Vine nurseries grow plants, not wine.

Only the geometry, the code, the declaration id and the year are fetched (`PROPERTYNAME`). The farm identifier and the other declaration details are not.

### planted_share

`parcel.planted_share = area(parcel ∩ union of the vine surfaces touching it) / area(parcel)`, between 0 and 1, computed in PostGIS (LV95, so areas are in m²). Result on 2026-11-23: 2611 parcels, 289 at 0, 193 in (0, 0.5], 1788 in (0.5, 1), 341 at 1; **2129 above 0.5**. That is about 530 ha planted out of the 603 ha of the cadastre.

Limits: the declarations cover farms that claim direct payments. Very small or hobby vineyards may be missing, so a parcel at 0 is "not declared as vineyard in 2025", not proof that it has no vines.

## Daily temperatures (MeteoSwiss, station NEU)

|                |                                                                                                                                                                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dataset        | SwissMetNet automatic weather stations, daily values — STAC collection `ch.meteoschweiz.ogd-smn`                                                                                                                                  |
| Producer       | MeteoSwiss (Federal Office of Meteorology and Climatology)                                                                                                                                                                        |
| Distributor    | [data.geo.admin.ch](https://data.geo.admin.ch/api/stac/v1/collections/ch.meteoschweiz.ogd-smn/items/neu), docs: [opendatadocs.meteoswiss.ch](https://opendatadocs.meteoswiss.ch/a-data-groundbased/a1-automatic-weather-stations) |
| Files          | `neu/ogd-smn_neu_d_historical.csv` (1864 → 31 Dec of last year), `neu/ogd-smn_neu_d_recent.csv` (1 Jan of this year → yesterday, updated daily)                                                                                   |
| Station        | Neuchâtel (NEU), 485 m, LV95 2563087 / 1205560                                                                                                                                                                                    |
| Parameter      | `tre200d0`: air temperature 2 m above ground, daily mean, °C                                                                                                                                                                      |
| Format         | `;`-separated, Latin-1, dates `dd.mm.yyyy HH:MM`                                                                                                                                                                                  |
| Access         | Open, no registration                                                                                                                                                                                                             |
| Terms          | Open Government Data, CC BY                                                                                                                                                                                                       |
| Attribution    | **Source : MétéoSuisse**                                                                                                                                                                                                          |
| Pipeline steps | `fetch_meteoswiss` → `tools/pipeline/.cache/ogd-smn_neu_d_*.csv`; `load_daily_temperature` → table `daily_temperature`                                                                                                            |

### What the data is

- 59 501 days from 1864-01-01, no empty daily mean (as of 2026-12-01).
- The recent file can lag: on 2026-12-01 it jumped from 26 November to 1 December. `load_daily_temperature` logs every gap and does not fill it; the next run adds the days MeteoSwiss publishes late. Heat sums over a gap are too low, which is why the domain `DailySeries` schema rejects gaps.
- Late publication is tolerated for 10 days (`LATE_PUBLICATION`). When the first missing day of a gap, or the last day of the series, is older than that, `load_daily_temperature` raises **before** writing to the database: it is a real hole, not a delay.

### Yearly switch

Each January MeteoSwiss moves last year from `recent` into `historical`, and `recent` restarts on 1 January. The exact switch date is not documented, so `fetch_meteoswiss` checks the cached `historical` by its **content**: when it does not reach 31 December of last year, it is downloaded again, on every run until MeteoSwiss has switched. A stale `historical` next to a fresh `recent` would otherwise leave the whole previous year out; the 10-day rule above makes that case fail loudly.

## Zones: localities, communes, lieux-dits (swisstopo)

The zones a wine label can name (ADR 0004 and its amendment). All three are swisstopo open government data: free use, **attribution required**: **Source : Office fédéral de topographie swisstopo**. Terms: [swisstopo OGD conditions](https://www.swisstopo.admin.ch/ogd-conditions); the STAC catalogue labels them "proprietary" but links to these conditions.

| Level             | Dataset                                                  | Format / access                                                                                                                                                       | Filter                                                    |
| ----------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Locality          | Official index of localities with postcode and perimeter | geo.admin.ch [identify API](https://api3.geo.admin.ch/rest/services/api/MapServer/identify), layer `ch.swisstopo-vd.ortschaftenverzeichnis_plz`, GeoJSON, pages of 50 | Bounding box of the vineyard parcels + 1 km               |
| Political commune | swissBOUNDARIES3D, table `tlm_hoheitsgebiet`             | GeoPackage (zip), newest edition from STAC `ch.swisstopo.swissboundaries3d`                                                                                           | Canton 24, `objektart = 'Gemeindegebiet'` (no lake areas) |
| Lieu-dit          | swissNAMES3D, `swissNAMES3D_PKT.csv`                     | CSV (zip), newest edition from STAC `ch.swisstopo.swissnames3d`                                                                                                       | `Flurname swisstopo`, `Lokalname swisstopo`, same box     |

- **CRS:** EPSG:2056 everywhere. swissBOUNDARIES3D carries heights; geometries are flattened (`ST_Force2D`).
- **Pipeline steps:** `fetch_zones` → `tools/pipeline/.cache/{localities_ne.geojson, swissboundaries3d.gpkg.zip, swissnames3d.csv.zip}` (again only with `--refresh`); `load_zones` → table `zone`; `attach_parcels` → `parcel.commune_id`, `locality_id`, `lieu_dit_id`, recomputed on every sync.
- **Editions:** the step asks the STAC catalogue for the newest edition (by `datetime`) instead of pinning a year, so next year's edition comes with `--refresh` and no code change.
- **Identify API:** free, no registration, subject to [fair use](https://www.geo.admin.ch/en/general-terms-of-use-fsdi) (the [API FAQ](https://api.geo.admin.ch/api/faq/index.html) quotes 20 requests per minute on average); a refresh makes 3 requests.

### Why these formats

- The locality index has no GeoPackage (CSV without geometry, shapefile, FileGDB, INTERLIS). The identify API returns GeoJSON for just the vineyard area, the format the pipeline already loads for parcels, with no new dependency.
- A GeoPackage is SQLite: read with Python's `sqlite3`; its geometry blob is a short header followed by standard WKB, which PostGIS reads.
- swissNAMES3D also exists as GeoPackage (460 MB), but lieux-dits are points and the CSV (32 MB zipped) already carries their coordinates.

### What the data is (as of 2026-12-04)

- 121 localities, 24 communes, 4114 lieux-dits in the box. Localities cover the territory without gaps; a locality can span two communes (Cormondrèche: Neuchâtel and Milvignes).
- Labels keep village names of merged communes: Auvernier is in Milvignes (2013), Cormondrèche in Neuchâtel (2021), Saint-Blaise in Laténa (2025). Hence the locality level.
- Locality names carry a canton suffix ("Cressier NE") and postal abbreviations ("St-Blaise"): `normalize_place_name` (migration 0004) maps them to one key.
- Attachment: every parcel has a commune and a locality; every parcel has a lieu-dit of its locality within 500 m (`MAX_LIEU_DIT_DISTANCE_M`). Distance from the lieu-dit point to the parcel: median 45 m, 90 % under 112 m, max 315 m; 231 parcels contain their lieu-dit.

# 0004 — Wine-first linking: terroir profile aggregated over a zone

- Status: accepted, amended 2026-12-04 (see [Amendment](#amendment-2026-12-04-locality-level-and-nearest-lieu-dit))
- Date: 2026-12-02
- Amends: [0003](0003-decoder-model.md) (the decoder input is a zone profile, not a single parcel)

## Context

The MVP started from the map: pick a parcel, pick a grape, get a profile. The primary user (PITCH §1) starts from a bottle, and a wine label almost never names its parcel. It names a grape, a vintage and at best a commune or a lieu-dit ("Pinot noir, Auvernier, 2023"). A consumer cannot link a bottle to a parcel, so a parcel-first flow answers a question they cannot ask.

## Decision

- **The flow starts from the wine:** grape, vintage, and a commune or lieu-dit. We resolve the most precise zone available and compute an aggregated terroir profile over the vineyard parcels inside it.
- **Zone levels, each with a confidence indicator:**

  | Level                            | Confidence | Available |
  | -------------------------------- | ---------- | --------- |
  | Commune                          | low        | M3b       |
  | Lieu-dit                         | medium     | M3b       |
  | Parcels declared by the producer | high       | later     |

- **Aggregation, all in SQL (PostGIS), never in API memory** (CLAUDE.md Geo):
  - weighted by parcel area;
  - numeric values (altitude, slope, sun exposure): weighted median plus range (min–max);
  - aspect: circular mean of the unit vectors, weighted by area, with its resultant length as a measure of spread;
  - soil: distribution (% of area per class); the dominant class drives the rules;
  - a heterogeneity flag when parcels differ a lot (wide altitude range, short aspect resultant, no dominant soil class). Thresholds are set in the implementing issue and documented in `docs/DECODER.md`.
- **The decoder works per grape variety:** Chasselas, Pinot noir, Chardonnay. Œil-de-Perdrix is a rosé style of Pinot noir, not a variety: it uses the Pinot noir phenology with a style variant on the profile. The decoder answers "what does this grape give in this zone and vintage", never "which wine is best on this parcel".
- **Phenology on a zone** (ADR 0003): the local temperature is corrected to the zone's weighted median altitude. Parcels at the extremes of the range are covered by the heterogeneity flag, not by one result per parcel.
- **The UI states the basis:** `Profil basé sur les parcelles viticoles de <commune>` (or of the lieu-dit), next to the confidence indicator.

## Consequences

- The entry point becomes a commune / lieu-dit autocomplete over official names. The map stays, as the view of the resolved zone.
- `DecodeInput` takes a zone profile (aggregates plus confidence and heterogeneity) instead of a `Parcel`. Rules read the dominant soil class and median values; their snapshot tests use zone fixtures.
- New API query: the profile of a zone, computed by one SQL aggregation over `parcel`.
- A commune-level profile is honest but coarse; the confidence indicator and the heterogeneity flag say so instead of hiding it.
- Lieu-dit names need an official source. Direct SITN access is blocked (HTTP 451) and is not worked around: candidates are the geodienste vineyard layer (if it carries the lieu-dit attribute) and swisstopo swissNAMES3D. The implementing issue checks coverage first.
- Producer-declared parcels (high confidence) need producer accounts or an agreement; they stay `later`.

## Amendment 2026-12-04: locality level and nearest lieu-dit

The data check for #55 changed two assumptions of the decision above.

### Context

- **A label names a locality, not always a commune.** "Auvernier" has been part of the commune of Milvignes since 2013, "Cormondrèche" part of Neuchâtel since 2021. Labels keep the village name; a lookup over political communes only would not find them.
- **Lieux-dits are points.** In swisstopo swissNAMES3D, lieux-dits (`Flurname swisstopo`) exist only as points: about 760 near the Neuchâtel vineyard parcels, 715 distinct names, 31 of them used more than once. A point has no area to aggregate a terroir over. The geodienste vineyard layer has no lieu-dit attribute.

### Decision

- **Three zone levels:**

  | Level                              | Source                                 | Confidence  |
  | ---------------------------------- | -------------------------------------- | ----------- |
  | Lieu-dit                           | swissNAMES3D (points)                  | medium      |
  | Locality (village, e.g. Auvernier) | Official locality directory (postcode) | low         |
  | Political commune (e.g. Milvignes) | swissBOUNDARIES3D                      | low         |
  | Parcels declared by the producer   | —                                      | high, later |

  A label "Auvernier" resolves to the locality Auvernier, not to the whole commune of Milvignes: it is what the producer means, and it is more precise. Localities cover the whole territory without gaps.

- **Resolution of a name.** Only zones holding at least one vineyard parcel are candidates (a "Cressier" in canton Fribourg, a mountain "La Sagne", drop out).
  - A name **without qualifier** resolves to a locality, then to a commune, then to a lieu-dit: a homonymous lieu-dit wins only when qualified. A label "Vaumarcus" means the village, not the field of the same name near it. A locality and a commune with the same name (Cortaillod) return the locality only, not two near-identical candidates.
  - A name **with a qualifier** ("Les Ruillères, Auvernier" or "…, Milvignes") resolves first to a zone, at any level, lying in the place the qualifier names (a lieu-dit before a locality before a commune); a locality lies in itself. The qualifier is the **containing** place: "Milvignes, Auvernier" is inverted and is not read as "the commune that contains Auvernier".
  - A qualifier that matches nothing is not dropped silently: the name is resolved without it, the answer says `ignored` and the confidence drops to `low`. An empty or blank qualifier counts as none.
  - **Confidence belongs to the resolution, not to the zone**: the same lieu-dit is `medium` when named alone and `low` when the label's qualifier contradicts it. It is carried by the resolved answer and by each candidate, so the client keeps it after fetching the chosen zone.
  - Real data (2026-12-04): among 1132 lieu-dit names within 500 m of a parcel, 2 equal a locality ("La Sagne", "Vaumarcus") and 1 a commune ("Les Verrières"); 14 of the 24 communes share their name with a locality.
- **Each parcel belongs to one locality and one commune**, those whose area contains its interior point (`ST_PointOnSurface`).
- **Each parcel is attached to the nearest lieu-dit of its locality**, in SQL (PostGIS nearest-neighbour search, `<->`), within a maximum distance of about 500 m; the final value is set and documented in the implementing PR. A parcel with no lieu-dit within that distance belongs to its locality only.
- **The zone of a lieu-dit is the set of its parcels**; its geometry is their union. No polygon is invented around the point.
- **The same lieu-dit name in several localities is resolved with the locality**; without it, the candidates are returned and nothing is guessed (ADR 0005 rule).
- The UI marks a lieu-dit zone as approximate: `Profil basé sur les parcelles viticoles proches du lieu-dit <nom>`.

### Consequences

- The `zone` table holds the three levels; the parcel → commune, locality and lieu-dit attachments are computed by the pipeline in SQL after every load and stored, so the API only reads them.
- Attachment is deterministic and testable (fixtures with known distances), but it is an approximation: two neighbouring lieux-dits split the parcels between them by distance, not by the boundaries growers know. The confidence stays `medium`, not `high`.
- Sources and attribution ("Source : Office fédéral de topographie swisstopo") go into `docs/DATA.md`.

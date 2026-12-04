# 0004 — Wine-first linking: terroir profile aggregated over a zone

- Status: accepted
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
- **The UI states the basis:** "Profil basé sur les parcelles viticoles de <commune>" (or of the lieu-dit), next to the confidence indicator.

## Consequences

- The entry point becomes a commune / lieu-dit autocomplete over official names. The map stays, as the view of the resolved zone.
- `DecodeInput` takes a zone profile (aggregates plus confidence and heterogeneity) instead of a `Parcel`. Rules read the dominant soil class and median values; their snapshot tests use zone fixtures.
- New API query: the profile of a zone, computed by one SQL aggregation over `parcel`.
- A commune-level profile is honest but coarse; the confidence indicator and the heterogeneity flag say so instead of hiding it.
- Lieu-dit names need an official source. Direct SITN access is blocked (HTTP 451) and is not worked around: candidates are the geodienste vineyard layer (if it carries the lieu-dit attribute) and swisstopo swissNAMES3D. The implementing issue checks coverage first.
- Producer-declared parcels (high confidence) need producer accounts or an agreement; they stay `later`.

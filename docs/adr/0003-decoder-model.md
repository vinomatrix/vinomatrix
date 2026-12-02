# 0003 — Decoder model: ripening timing after van Leeuwen, GFV phenology

- Status: accepted
- Date: 2026-11-30
- Amended by: [0004](0004-wine-terroir-linking-unit.md) (the decoder input is a zone profile, not a single parcel)

## Context

The decoder (M3) must be deterministic, explainable and testable, and every rule must be defensible in front of an oenologist (M6). Rules invented from intuition would be easy to write and impossible to defend. We need a model from the literature, with published parameters for the grapes grown in Neuchâtel, and inputs we can compute from open data.

## Decision

- **Framework:** the terroir work of Kees van Leeuwen and co-authors. Terroir acts through temperature (ripening timing), water status, nitrogen and cultivar.
- **Central quantity:** the estimated ripening date of a grape on a parcel in a vintage, compared with the ideal window 10 September – 10 October.
- **Phenology:** the GFV heat-sum model (Parker et al. 2011, 2013), base 0 °C from 1 March, with the published F\* per variety, including the Swiss crosses Gamaret and Garanoir. GSR (sugar ripeness) can replace the veraison-based estimate for the varieties it covers; it has no threshold for Chasselas, Gamaret or Garanoir.
- **Temperature:** MeteoSwiss daily data for the vintage at the Neuchâtel station, corrected to the parcel altitude with 0.65 °C per 100 m.
- **Profile:** ordinal effects (−, 0, +) on acidity, body, tannin (reds) and aromatic freshness. The sources give directions, not magnitudes; we do not invent magnitudes.
- **Out of the MVP:** the drinking window and sweetness. They depend on winemaking and ageing, not on terroir, and no source in this body of work supports them. PITCH and BACKLOG are updated accordingly.
- `docs/DECODER.md` is the reference: formulas, parameter tables with citations, candidate rules, gaps. A rule cites the section it implements.

## Consequences

- M2 gains a per-parcel local temperature (station plus altitude correction); soil becomes a secondary, _estimated_ input.
- A new pipeline step loads MeteoSwiss daily temperatures; the GFV computation itself is pure and lives in `packages/domain`.
- Each vintage gets its own result from real temperatures, which is the strongest part of the model.
- Weak spots are explicit: no GSR for Chasselas, soil water capacity, slope/aspect correction, Müller-Thurgau. The UI marks estimated inputs.
- The M4 cellar status chip (à boire / garder / apogée) relied on the drinking window; it moves to `later`.

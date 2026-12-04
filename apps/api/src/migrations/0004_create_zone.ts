import { Effect } from "effect";
import { SqlClient } from "effect/sql";

// Zones a wine label can name (ADR 0004 and its amendment): lieux-dits (points), localities and
// political communes (areas), loaded by tools/pipeline (load_zones). Geometry stays in LV95.
// Parcels are attached to their locality and nearest lieu-dit by the pipeline (attach_parcels).
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE EXTENSION IF NOT EXISTS unaccent`;
  // Label spelling → lookup key: "St-Blaise" = "St Blaise" = "St. Blaise" = "Saint-Blaise",
  // "Cressier NE" = "Cressier (NE)" = "cressier", "Champ-du-Moulin" = "champ du moulin"
  // (tests: tools/pipeline/tests/test_zone_names.py). The two-argument unaccent with a qualified
  // dictionary keeps the function immutable, so it can feed a generated column and an index.
  // POSIX classes instead of backslash escapes, which a JS template would swallow.
  yield* sql`
    CREATE FUNCTION normalize_place_name(name text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
      SELECT btrim(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              regexp_replace(
                lower(public.unaccent('public.unaccent'::regdictionary, name)),
                '[[:space:]]+[(]?ne[)]?$', ''),
              '[[:<:]]st[.]?[-[:space:]]+', 'saint-', 'g'),
            '[[:<:]]ste[.]?[-[:space:]]+', 'sainte-', 'g'),
          '[-''’[:space:]]+', ' ', 'g'))
    $$
  `;
  yield* sql`
    CREATE TABLE zone (
      id text PRIMARY KEY,
      level text NOT NULL CHECK (level IN ('lieu_dit', 'locality', 'commune')),
      name text NOT NULL,
      name_norm text GENERATED ALWAYS AS (normalize_place_name(name)) STORED,
      locality_id text REFERENCES zone (id) ON DELETE SET NULL,
      geom geometry(Geometry, 2056) NOT NULL,
      loaded_at timestamptz NOT NULL DEFAULT now()
    )
  `;
  yield* sql`COMMENT ON COLUMN zone.id IS 'Stable source id, prefixed by level: lieu_dit:<swissNAMES3D UUID>, locality:<PLZ>-<extra digit>, commune:<BFS number>'`;
  yield* sql`COMMENT ON COLUMN zone.locality_id IS 'For a lieu-dit: the locality containing its point'`;
  // Not unique: a lieu-dit name can exist in several localities, and the API returns them all.
  yield* sql`CREATE INDEX zone_name_norm_idx ON zone (name_norm)`;
  yield* sql`CREATE INDEX zone_geom_idx ON zone USING GIST (geom)`;
  yield* sql`
    ALTER TABLE parcel
      ADD COLUMN commune_id text REFERENCES zone (id) ON DELETE SET NULL,
      ADD COLUMN locality_id text REFERENCES zone (id) ON DELETE SET NULL,
      ADD COLUMN lieu_dit_id text REFERENCES zone (id) ON DELETE SET NULL
  `;
  yield* sql`COMMENT ON COLUMN parcel.lieu_dit_id IS 'Nearest lieu-dit of the same locality within the max distance; NULL beyond it'`;
  // Postgres does not index foreign keys; the main read is "all parcels of this zone".
  yield* sql`CREATE INDEX parcel_commune_id_idx ON parcel (commune_id)`;
  yield* sql`CREATE INDEX parcel_locality_id_idx ON parcel (locality_id)`;
  yield* sql`CREATE INDEX parcel_lieu_dit_id_idx ON parcel (lieu_dit_id)`;
});

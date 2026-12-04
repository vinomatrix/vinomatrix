import {
  MultiPolygon,
  type Zone,
  ZoneId,
  ZoneLevel,
  type ZoneRef,
} from "@vinomatrix/domain/schema";
import { type ZoneMatch, confidenceOf } from "@vinomatrix/domain/zones";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

export interface ZoneMatches {
  // The qualifier as the database normalizes it; null without a qualifier.
  readonly qualifierKey: string | null;
  readonly matches: readonly ZoneMatch[];
}

const MatchRow = Schema.Struct({
  id: ZoneId,
  name: Schema.String,
  level: ZoneLevel,
  locality_id: Schema.NullOr(ZoneId),
  locality_name: Schema.NullOr(Schema.String),
  locality_key: Schema.NullOr(Schema.String),
  commune_keys: Schema.Array(Schema.String),
  parcel_count: Schema.Int,
  qualifier_key: Schema.NullOr(Schema.String),
});
const decodeMatchRows = Schema.decodeUnknownEffect(Schema.Array(MatchRow));

const ZoneRow = Schema.Struct({
  id: ZoneId,
  name: Schema.String,
  level: ZoneLevel,
  locality_id: Schema.NullOr(ZoneId),
  locality_name: Schema.NullOr(Schema.String),
  communes: Schema.fromJsonString(Schema.Array(Schema.Struct({ id: ZoneId, name: Schema.String }))),
  parcel_count: Schema.Int,
  geometry: Schema.fromJsonString(MultiPolygon),
});
const decodeZoneRows = Schema.decodeUnknownEffect(Schema.Array(ZoneRow));

const localityRef = (id: ZoneId | null, name: string | null): ZoneRef | null =>
  id === null || name === null ? null : { id, name };

// Outbound port for zones (ADR 0001). SQL and decoding failures are defects: the API answers 500.
// Only zones holding vineyard parcels exist for the API: a zone without vines has nothing to profile.
export class ZoneRepo extends Context.Service<
  ZoneRepo,
  {
    readonly matches: (name: string, qualifier: string | undefined) => Effect.Effect<ZoneMatches>;
    readonly findById: (id: ZoneId) => Effect.Effect<Option.Option<Zone>>;
  }
>()("vinomatrix/ZoneRepo") {
  // PostGIS adapter. Names are compared through normalize_place_name (migration 0004), the
  // only implementation of the normalisation. Geometry: EPSG:2056 stored, 4326 served.
  static readonly layer = Layer.effect(
    ZoneRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      // The parcels of a zone, whatever its level. Three ORed conditions rather than a CASE:
      // Postgres combines the three foreign-key indexes (BitmapOr), where a CASE forces a
      // sequential scan of `parcel` (EXPLAIN on real data: 0.35 ms against 2.95 ms).
      const ofZone = sql`(
        (z.level = 'locality' AND p.locality_id = z.id)
        OR (z.level = 'commune' AND p.commune_id = z.id)
        OR (z.level = 'lieu_dit' AND p.lieu_dit_id = z.id)
      )`;

      // Light: no geometry, enough for the rule and for a list of candidates.
      const matches = Effect.fn("ZoneRepo.matches")(function* (
        name: string,
        qualifier: string | undefined,
      ) {
        const rows = yield* sql`
          SELECT z.id, z.name, z.level,
                 l.id AS locality_id, l.name AS locality_name, l.name_norm AS locality_key,
                 v.commune_keys, v.parcel_count,
                 normalize_place_name(${qualifier ?? null}) AS qualifier_key
          FROM zone z
          LEFT JOIN zone l ON l.id = z.locality_id
          CROSS JOIN LATERAL (
            SELECT count(*)::int AS parcel_count,
                   coalesce(array_agg(DISTINCT c.name_norm) FILTER (WHERE c.id IS NOT NULL), '{}')
                     AS commune_keys
            FROM parcel p
            LEFT JOIN zone c ON c.id = p.commune_id
            WHERE ${ofZone}
          ) v
          WHERE z.name_norm = normalize_place_name(${name}) AND v.parcel_count > 0
          ORDER BY z.level, z.name, z.id
        `.pipe(Effect.orDie);
        const decoded = yield* decodeMatchRows(rows).pipe(Effect.orDie);
        return {
          qualifierKey: decoded[0]?.qualifier_key ?? null,
          matches: decoded.map((row): ZoneMatch => ({
            id: row.id,
            name: row.name,
            level: row.level,
            locality: localityRef(row.locality_id, row.locality_name),
            parcelCount: row.parcel_count,
            localityKey: row.locality_key,
            communeKeys: row.commune_keys,
          })),
        };
      });

      const findById = Effect.fn("ZoneRepo.findById")(function* (id: ZoneId) {
        // A lieu-dit is a point in the source: its geometry is the union of its parcels.
        const rows = yield* sql`
          SELECT z.id, z.name, z.level,
                 l.id AS locality_id, l.name AS locality_name,
                 cm.communes, v.parcel_count,
                 ST_AsGeoJSON(
                   ST_Transform(ST_Multi(CASE WHEN z.level = 'lieu_dit' THEN v.parcels ELSE z.geom END), 4326),
                   6
                 ) AS geometry
          FROM zone z
          LEFT JOIN zone l ON l.id = z.locality_id
          CROSS JOIN LATERAL (
            SELECT count(*)::int AS parcel_count, ST_Union(p.geom) AS parcels
            FROM parcel p
            WHERE ${ofZone}
          ) v
          CROSS JOIN LATERAL (
            SELECT coalesce(
                     json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.name),
                     '[]'
                   )::text AS communes
            FROM zone c
            WHERE c.id IN (SELECT p.commune_id FROM parcel p WHERE ${ofZone})
          ) cm
          WHERE z.id = ${id} AND v.parcel_count > 0
        `.pipe(Effect.orDie);
        const [row] = yield* decodeZoneRows(rows).pipe(Effect.orDie);
        if (row === undefined) return Option.none();
        return Option.some<Zone>({
          id: row.id,
          name: row.name,
          level: row.level,
          confidence: confidenceOf(row.level),
          locality: localityRef(row.locality_id, row.locality_name),
          communes: row.communes,
          parcelCount: row.parcel_count,
          geometry: row.geometry,
        });
      });

      return ZoneRepo.of({ matches, findById });
    }),
  );

  // In-memory adapter for handler tests: the given matches for any name, zones by id.
  static readonly layerMemory = (fixture: {
    readonly matches: ZoneMatches;
    readonly zones: readonly Zone[];
  }) =>
    Layer.succeed(
      ZoneRepo,
      ZoneRepo.of({
        matches: () => Effect.succeed(fixture.matches),
        findById: (id) =>
          Effect.succeed(Option.fromNullishOr(fixture.zones.find((z) => z.id === id))),
      }),
    );
}

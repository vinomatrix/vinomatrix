import {
  MultiPolygon,
  type Zone,
  ZoneId,
  ZoneLevel,
  type ZoneRef,
} from "@vinomatrix/domain/schema";
import type { ZoneMatch } from "@vinomatrix/domain/zones";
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
});
const decodeMatchRows = Schema.decodeUnknownEffect(Schema.Array(MatchRow));

const KeyRow = Schema.Struct({ key: Schema.NullOr(Schema.String) });
const decodeKeyRows = Schema.decodeUnknownEffect(Schema.Array(KeyRow));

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

      // A qualifier that normalizes to nothing (" ", " NE") was not meaningfully given: null.
      const qualifierKeyOf = Effect.fn("ZoneRepo.qualifierKey")(function* (qualifier: string) {
        const rows = yield* sql`SELECT NULLIF(normalize_place_name(${qualifier}), '') AS key`.pipe(
          Effect.orDie,
        );
        const [row] = yield* decodeKeyRows(rows).pipe(Effect.orDie);
        return row?.key ?? null;
      });

      // Light: no geometry, enough for the rule and for a list of candidates.
      const matches = Effect.fn("ZoneRepo.matches")(function* (
        name: string,
        qualifier: string | undefined,
      ) {
        // A locality lies in itself: "Auvernier, Auvernier" agrees with the locality Auvernier.
        // A commune is already among the communes of its own parcels.
        const lookup = sql`
          SELECT z.id, z.name, z.level,
                 l.id AS locality_id, l.name AS locality_name,
                 CASE WHEN z.level = 'locality' THEN z.name_norm ELSE l.name_norm END
                   AS locality_key,
                 v.commune_keys, v.parcel_count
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
        // Two queries kept apart (the key exists even when nothing matches), run concurrently.
        const [rows, qualifierKey] = yield* Effect.all(
          [lookup, qualifier === undefined ? Effect.succeed(null) : qualifierKeyOf(qualifier)],
          { concurrency: 2 },
        );
        const decoded = yield* decodeMatchRows(rows).pipe(Effect.orDie);
        return {
          qualifierKey,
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
        // - The union is aggregated for lieux-dits only: FILTER, because a CASE around an
        //   aggregate does not stop Postgres from computing it.
        // - ST_CollectionExtract(…, 3) keeps the polygonal parts: the column accepts any
        //   geometry, and a GeometryCollection would not decode as MultiPolygon.
        // - One pass over the parcels gives the count, the union and the commune ids.
        const rows = yield* sql`
          SELECT z.id, z.name, z.level,
                 l.id AS locality_id, l.name AS locality_name,
                 cm.communes, v.parcel_count,
                 ST_AsGeoJSON(
                   ST_Transform(
                     ST_Multi(ST_CollectionExtract(
                       CASE WHEN z.level = 'lieu_dit' THEN v.parcels ELSE z.geom END, 3)),
                     4326),
                   6
                 ) AS geometry
          FROM zone z
          LEFT JOIN zone l ON l.id = z.locality_id
          CROSS JOIN LATERAL (
            SELECT count(*)::int AS parcel_count,
                   ST_Union(p.geom) FILTER (WHERE z.level = 'lieu_dit') AS parcels,
                   array_agg(DISTINCT p.commune_id) AS commune_ids
            FROM parcel p
            WHERE ${ofZone}
          ) v
          CROSS JOIN LATERAL (
            SELECT coalesce(
                     json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.name),
                     '[]'
                   )::text AS communes
            FROM zone c
            WHERE c.id = ANY (v.commune_ids)
          ) cm
          WHERE z.id = ${id} AND v.parcel_count > 0
        `.pipe(Effect.orDie);
        const [row] = yield* decodeZoneRows(rows).pipe(Effect.orDie);
        if (row === undefined) return Option.none();
        return Option.some<Zone>({
          id: row.id,
          name: row.name,
          level: row.level,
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

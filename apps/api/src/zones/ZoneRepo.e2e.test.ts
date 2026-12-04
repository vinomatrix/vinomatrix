import { Zone, ZoneResolution } from "@vinomatrix/domain/schema";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { SqlClient } from "effect/sql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgLive } from "../db/Db.ts";
import { ParcelRepo } from "../parcels/ParcelRepo.ts";
import { ApiRoutes } from "../server.ts";
import { ZoneRepo } from "./ZoneRepo.ts";

// HTTP → handler → ZoneRepo → PostGIS, against a migrated database (`pnpm db:migrate`).
// Test zones and parcels sit near Schaffhausen, apart from the NE vineyards and from the parcel
// e2e data (Basel), and are removed afterwards.
//
//   locality "St-Testin" (1 km square)  ⊃  parcels TEST_ZONE_1, TEST_ZONE_2, lieu-dit "Les Essais"
//   locality "Sans-Vignes" (next to it)    no parcel: invisible to the API
//   locality "Collectif" (further east)    stored as a GeometryCollection, parcel TEST_ZONE_3

const runSql = (statement: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, unknown>) =>
  Effect.runPromise(
    Effect.flatMap(SqlClient.SqlClient, statement).pipe(Effect.provide(PgLive), Effect.orDie),
  );

// starts_with, not LIKE: `_` is a LIKE wildcard and would widen the delete.
const cleanUp = () =>
  runSql((sql) =>
    Effect.andThen(
      sql`DELETE FROM parcel WHERE starts_with(source_id, 'TEST_ZONE_')`,
      sql`DELETE FROM zone WHERE starts_with(split_part(id, ':', 2), 'test_e2e_')`,
    ),
  );

describe.skipIf(!process.env.DATABASE_URL)("/zones against PostGIS", () => {
  const { handler, dispose } = HttpRouter.toWebHandler(
    ApiRoutes.pipe(
      Layer.provide([ParcelRepo.layer, ZoneRepo.layer]),
      Layer.provide(PgLive),
      Layer.provideMerge(HttpServer.layerServices),
      Layer.orDie,
    ),
  );
  const get = (path: string) => handler(new Request(`http://localhost${path}`));

  beforeAll(async () => {
    await cleanUp();
    await runSql((sql) =>
      Effect.andThen(
        sql`
          INSERT INTO zone (id, level, name, geom) VALUES
            ('locality:test_e2e_1', 'locality', 'St-Testin',
             ST_Multi(ST_MakeEnvelope(2690000, 1283000, 2691000, 1284000, 2056))),
            ('locality:test_e2e_2', 'locality', 'Sans-Vignes',
             ST_Multi(ST_MakeEnvelope(2691000, 1283000, 2692000, 1284000, 2056))),
            ('commune:test_e2e_c', 'commune', 'Testcommune',
             ST_Multi(ST_MakeEnvelope(2690000, 1283000, 2692000, 1284000, 2056))),
            ('locality:test_e2e_3', 'locality', 'Collectif',
             ST_GeomFromText('GEOMETRYCOLLECTION(POLYGON((2693000 1283000, 2694000 1283000,
               2694000 1284000, 2693000 1284000, 2693000 1283000)),
               LINESTRING(2693000 1283000, 2694000 1284000))', 2056)),
            ('lieu_dit:test_e2e_l', 'lieu_dit', 'Les Essais',
             ST_SetSRID(ST_MakePoint(2690105, 1283105), 2056))
        `,
        Effect.andThen(
          sql`UPDATE zone SET locality_id = 'locality:test_e2e_1' WHERE id = 'lieu_dit:test_e2e_l'`,
          sql`
            INSERT INTO parcel (source_id, geom, surface_m2, commune_id, locality_id, lieu_dit_id)
            VALUES
              ('TEST_ZONE_1', ST_Multi(ST_MakeEnvelope(2690100, 1283100, 2690110, 1283110, 2056)),
               100, 'commune:test_e2e_c', 'locality:test_e2e_1', 'lieu_dit:test_e2e_l'),
              ('TEST_ZONE_2', ST_Multi(ST_MakeEnvelope(2690200, 1283100, 2690210, 1283110, 2056)),
               100, 'commune:test_e2e_c', 'locality:test_e2e_1', 'lieu_dit:test_e2e_l'),
              ('TEST_ZONE_3', ST_Multi(ST_MakeEnvelope(2693100, 1283100, 2693110, 1283110, 2056)),
               100, NULL, 'locality:test_e2e_3', NULL)
          `,
        ),
      ),
    );
  });
  afterAll(async () => {
    await cleanUp();
    await dispose();
  });

  const resolve = async (query: string) => {
    const response = await get(`/zones/resolve?${query}`);
    return {
      status: response.status,
      body:
        response.status === 200
          ? Schema.decodeUnknownSync(ZoneResolution)(await response.json())
          : null,
    };
  };

  it.each(["St-Testin", "st testin", "ST. TESTIN", "Saint-Testin"])(
    "normalizes the label spelling %j to the locality",
    async (name) => {
      const { body } = await resolve(`name=${encodeURIComponent(name)}`);
      expect(body?._tag === "Resolved" && body.zone.id).toBe("locality:test_e2e_1");
    },
  );

  it("serves the locality area in WGS84 with its parcels and communes", async () => {
    const { body } = await resolve("name=St-Testin");
    if (body?._tag !== "Resolved") throw new Error("expected Resolved");
    expect([body.qualifier, body.confidence]).toEqual(["none", "low"]);
    expect(body.zone).toMatchObject({
      level: "locality",
      parcelCount: 2,
      communes: [{ id: "commune:test_e2e_c", name: "Testcommune" }],
    });
    const [lon, lat] = body.zone.geometry.coordinates[0]?.[0]?.[0] ?? [];
    expect(lon).toBeCloseTo(8.63, 1); // Schaffhausen, not LV95 metres
    expect(lat).toBeCloseTo(47.7, 1);
  });

  it("serves a lieu-dit as the union of its parcels", async () => {
    const { body } = await resolve("name=Les%20Essais&qualifier=St-Testin");
    if (body?._tag !== "Resolved") throw new Error("expected Resolved");
    expect([body.qualifier, body.confidence]).toEqual(["matched", "medium"]);
    expect(body.zone).toMatchObject({
      level: "lieu_dit",
      locality: { id: "locality:test_e2e_1", name: "St-Testin" },
      parcelCount: 2,
    });
    expect(body.zone.geometry.coordinates).toHaveLength(2); // two separate parcels
  });

  it("treats an empty qualifier, or one that normalizes to nothing, as no qualifier", async () => {
    for (const blank of ["", "%20", "%20NE"]) {
      const { body } = await resolve(`name=Les%20Essais&qualifier=${blank}`);
      if (body?._tag !== "Resolved") throw new Error("expected Resolved");
      expect([body.qualifier, body.confidence]).toEqual(["none", "medium"]);
    }
  });

  it("accepts a locality's own name as qualifier (St-Testin, St-Testin)", async () => {
    const { body } = await resolve("name=St-Testin&qualifier=Saint-Testin");
    if (body?._tag !== "Resolved") throw new Error("expected Resolved");
    expect([body.zone.id, body.qualifier]).toEqual(["locality:test_e2e_1", "matched"]);
  });

  it("serves the polygons of a zone stored as a GeometryCollection", async () => {
    const { status, body } = await resolve("name=Collectif");
    expect(status).toBe(200);
    if (body?._tag !== "Resolved") throw new Error("expected Resolved");
    expect(body.zone.geometry.type).toBe("MultiPolygon");
    expect(body.zone.geometry.coordinates).toHaveLength(1); // the line is dropped
  });

  it("ignores zones without vineyard parcels", async () => {
    expect((await resolve("name=Sans-Vignes")).status).toBe(404);
    expect((await get("/zones/locality%3Atest_e2e_2")).status).toBe(404);
  });

  it("GET /zones/:id returns the chosen zone", async () => {
    const response = await get(`/zones/${encodeURIComponent("lieu_dit:test_e2e_l")}`);
    expect(response.status).toBe(200);
    const zone = Schema.decodeUnknownSync(Zone)(await response.json());
    expect(zone.name).toBe("Les Essais");
  });
});

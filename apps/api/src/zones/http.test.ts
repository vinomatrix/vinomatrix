import { type Zone, ZoneId, ZoneResolution } from "@vinomatrix/domain/schema";
import type { ZoneMatch } from "@vinomatrix/domain/zones";
import { Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { afterAll, describe, expect, it } from "vitest";
import { ParcelRepo } from "../parcels/ParcelRepo.ts";
import { ApiRoutes } from "../server.ts";
import { ZoneRepo, type ZoneMatches } from "./ZoneRepo.ts";

const id = Schema.decodeSync(ZoneId);
const AUVERNIER = id("locality:2012-00");
const RUILLERES_A = id("lieu_dit:A");
const RUILLERES_B = id("lieu_dit:B");

const match = (
  zoneId: ZoneId,
  level: ZoneMatch["level"],
  localityKey: string | null,
  communeKeys: string[],
): ZoneMatch => ({
  id: zoneId,
  name: "Les Ruillères",
  level,
  locality: localityKey === null ? null : { id: AUVERNIER, name: "Auvernier" },
  parcelCount: 4,
  localityKey,
  communeKeys,
});

const zone = (zoneId: ZoneId, level: Zone["level"]): Zone => ({
  id: zoneId,
  name: "Les Ruillères",
  level,
  locality: level === "lieu_dit" ? { id: AUVERNIER, name: "Auvernier" } : null,
  communes: [{ id: id("commune:6416"), name: "Milvignes" }],
  parcelCount: 4,
  geometry: {
    type: "MultiPolygon",
    coordinates: [
      [
        [
          [6.87, 46.97],
          [6.88, 46.97],
          [6.88, 46.98],
          [6.87, 46.97],
        ],
      ],
    ],
  },
});

// Same routes as production, with in-memory repos instead of PostGIS.
const routes = (matches: ZoneMatches) => {
  const { handler, dispose } = HttpRouter.toWebHandler(
    ApiRoutes.pipe(
      Layer.provide([
        ParcelRepo.layerMemory([]),
        ZoneRepo.layerMemory({
          matches,
          zones: [zone(RUILLERES_A, "lieu_dit"), zone(RUILLERES_B, "lieu_dit")],
        }),
      ]),
      Layer.provideMerge(HttpServer.layerServices),
    ),
  );
  return {
    dispose,
    get: (path: string) => handler(new Request(`http://localhost${path}`)),
  };
};

const resolution = async (response: Response) => {
  expect(response.status).toBe(200);
  return Schema.decodeUnknownSync(ZoneResolution)(await response.json());
};

describe("GET /zones/resolve", () => {
  const one = routes({
    qualifierKey: "cortaillod",
    matches: [match(RUILLERES_A, "lieu_dit", "auvernier", ["milvignes"])],
  });
  const two = routes({
    qualifierKey: null,
    matches: [
      match(RUILLERES_A, "lieu_dit", "auvernier", ["milvignes"]),
      match(RUILLERES_B, "lieu_dit", "bevaix", ["la grande beroche"]),
    ],
  });
  const none = routes({ qualifierKey: null, matches: [] });
  afterAll(async () => {
    await Promise.all([one.dispose(), two.dispose(), none.dispose()]);
  });

  it("resolves with the full zone, and marks a qualifier that matched nothing", async () => {
    const body = await resolution(
      await one.get("/zones/resolve?name=Les%20Ruill%C3%A8res&qualifier=Cortaillod"),
    );
    expect(body._tag).toBe("Resolved");
    if (body._tag !== "Resolved") return;
    expect(body.zone.id).toBe(RUILLERES_A);
    expect(body.zone.geometry.type).toBe("MultiPolygon");
    expect(body.qualifier).toBe("ignored");
    expect(body.confidence).toBe("low");
  });

  it("returns light candidates, without geometry, when the name is ambiguous", async () => {
    const response = await two.get("/zones/resolve?name=Les%20Ruill%C3%A8res");
    const raw = (await response.clone().json()) as { candidates: Record<string, unknown>[] };
    const body = await resolution(response);
    expect(body._tag).toBe("Ambiguous");
    if (body._tag !== "Ambiguous") return;
    expect(body.candidates.map((c) => c.id)).toEqual([RUILLERES_A, RUILLERES_B]);
    // No qualifier given: "none", not a misleading "matched".
    expect(body.qualifier).toBe("none");
    // Only the light fields: the qualifier keys of the matches are dropped by encoding.
    expect(raw.candidates.map((c) => Object.keys(c).sort())).toEqual([
      ["confidence", "id", "level", "locality", "name", "parcelCount"],
      ["confidence", "id", "level", "locality", "name", "parcelCount"],
    ]);
    expect(body.candidates.map((c) => c.confidence)).toEqual(["medium", "medium"]);
  });

  it("answers 404 when no zone with vines has that name", async () => {
    const response = await none.get("/zones/resolve?name=Nowhere");
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ _tag: "ZoneNotFound", name: "Nowhere" });
  });

  it("accepts an empty qualifier instead of answering 400", async () => {
    // The empty fake finds nothing: 404 means the query decoded, the qualifier was accepted.
    expect((await none.get("/zones/resolve?name=Auvernier&qualifier=")).status).toBe(404);
  });

  it.each([
    ["missing", "/zones/resolve"],
    ["empty", "/zones/resolve?name="],
    ["too long", `/zones/resolve?name=${"a".repeat(101)}`],
  ])("answers 400 for a name %s", async (_label, path) => {
    expect((await none.get(path)).status).toBe(400);
  });
});

describe("GET /zones/:id", () => {
  const api = routes({ qualifierKey: null, matches: [] });
  afterAll(api.dispose);

  it("returns the zone the user chose among the candidates", async () => {
    const response = await api.get(`/zones/${encodeURIComponent(RUILLERES_B)}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: RUILLERES_B, level: "lieu_dit" });
  });

  it("answers 404 UnknownZone, with the id, for an unknown zone", async () => {
    const response = await api.get("/zones/locality%3A9999-00");
    expect(response.status).toBe(404);
    // Not ZoneNotFound with the id in `name`: a client would show the id as a place name.
    expect(await response.json()).toEqual({ _tag: "UnknownZone", id: "locality:9999-00" });
  });
});

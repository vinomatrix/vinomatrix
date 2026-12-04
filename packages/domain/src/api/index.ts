import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";
import { Bbox } from "../schema/Bbox.ts";
import { ParcelCollection } from "../schema/Parcel.ts";
import {
  PlaceName,
  Qualifier,
  UnknownZone,
  Zone,
  ZoneId,
  ZoneNotFound,
  ZoneResolution,
} from "../schema/Zone.ts";

// HttpApi contract shared by apps/api (implements it) and apps/web (calls it).

export class SystemGroup extends HttpApiGroup.make("system", { topLevel: true }).add(
  HttpApiEndpoint.get("health", "/health", { success: HttpApiSchema.NoContent }),
) {}

export class ParcelsGroup extends HttpApiGroup.make("parcels")
  .add(
    HttpApiEndpoint.get("list", "/", {
      query: { bbox: Bbox },
      success: ParcelCollection,
    }),
  )
  .prefix("/parcels") {}

// Wine-first linking (ADR 0004): the place named on a label → the zone whose parcels are profiled.
export class ZonesGroup extends HttpApiGroup.make("zones")
  .add(
    // "Auvernier", or "Les Ruillères" with qualifier "Auvernier". Ambiguous names return light
    // candidates; the client asks for the chosen one with `get`.
    HttpApiEndpoint.get("resolve", "/resolve", {
      query: { name: PlaceName, qualifier: Schema.optional(Qualifier) },
      success: ZoneResolution,
      error: ZoneNotFound,
    }),
    HttpApiEndpoint.get("get", "/:id", {
      params: { id: ZoneId },
      success: Zone,
      error: UnknownZone,
    }),
  )
  .prefix("/zones") {}

export class VinomatrixApi extends HttpApi.make("vinomatrix")
  .add(SystemGroup)
  .add(ParcelsGroup)
  .add(ZonesGroup) {}

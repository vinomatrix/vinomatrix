import { Schema } from "effect";
import { MultiPolygon } from "./Parcel.ts";

// Zones a wine label can name (ADR 0004 and its amendment). Ids are stable source ids prefixed by
// level, e.g. "locality:2012-00" (Auvernier), "commune:6416" (Milvignes), "lieu_dit:<uuid>".
export const ZoneId = Schema.NonEmptyString.pipe(Schema.brand("ZoneId"));
export type ZoneId = typeof ZoneId.Type;

export const ZoneLevel = Schema.Literals(["lieu_dit", "locality", "commune"]);
export type ZoneLevel = typeof ZoneLevel.Type;

// "high" (parcels declared by the producer) comes later.
export const Confidence = Schema.Literals(["low", "medium"]);
export type Confidence = typeof Confidence.Type;

// A place name as typed or read on a label. Matching ignores case, accents and punctuation.
export const PlaceName = Schema.NonEmptyString.check(Schema.isMaxLength(100));

export const ZoneRef = Schema.Struct({ id: ZoneId, name: Schema.String });
export type ZoneRef = typeof ZoneRef.Type;

// Light form, for a choice between ambiguous names: no geometry. Carries the confidence of the
// resolution, so the client keeps it after fetching the chosen zone by id.
export const ZoneCandidate = Schema.Struct({
  id: ZoneId,
  name: Schema.String,
  level: ZoneLevel,
  confidence: Confidence,
  // The locality a lieu-dit lies in; null for localities and communes.
  locality: Schema.NullOr(ZoneRef),
  parcelCount: Schema.Int,
});
export type ZoneCandidate = typeof ZoneCandidate.Type;

// Full form. Geometry in WGS84: the area of a locality or commune; for a lieu-dit, which is a
// point in the source, the union of its parcels. No confidence: it belongs to the resolution
// of a label (the same zone is less sure when the label's qualifier matched nothing).
export const Zone = Schema.Struct({
  id: ZoneId,
  name: Schema.String,
  level: ZoneLevel,
  locality: Schema.NullOr(ZoneRef),
  // Communes holding the zone's vineyard parcels: a locality can span two (Cormondrèche).
  communes: Schema.Array(ZoneRef),
  parcelCount: Schema.Int,
  geometry: MultiPolygon,
});
export type Zone = typeof Zone.Type;

// A qualifier names the place that contains the name: "Les Ruillères, Auvernier" (locality),
// "Auvernier, Milvignes" (commune). Empty, blank or " NE" counts as none.
export const Qualifier = Schema.String.check(Schema.isMaxLength(100));

// What became of the qualifier: none was given, it picked the zone, or it matched nothing and
// the name was resolved without it (confidence then lowered).
export const QualifierUse = Schema.Literals(["none", "matched", "ignored"]);
export type QualifierUse = typeof QualifierUse.Type;

export const ZoneResolution = Schema.Union([
  Schema.TaggedStruct("Resolved", { zone: Zone, confidence: Confidence, qualifier: QualifierUse }),
  Schema.TaggedStruct("Ambiguous", {
    candidates: Schema.Array(ZoneCandidate),
    qualifier: QualifierUse,
  }),
]);
export type ZoneResolution = typeof ZoneResolution.Type;

// No zone with vines has this place name (GET /zones/resolve).
export class ZoneNotFound extends Schema.TaggedError<ZoneNotFound>()(
  "ZoneNotFound",
  { name: Schema.String },
  { httpApiStatus: 404 },
) {}

// No zone with vines has this id (GET /zones/:id). Distinct from ZoneNotFound, so a client never
// shows an id as if it were a place name.
export class UnknownZone extends Schema.TaggedError<UnknownZone>()(
  "UnknownZone",
  { id: ZoneId },
  { httpApiStatus: 404 },
) {}

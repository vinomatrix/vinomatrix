import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { ZoneId, type ZoneLevel } from "../schema/Zone.ts";
import { type ZoneDecision, type ZoneMatch, resolveZone } from "./resolveZone.ts";

const zone = (
  id: string,
  level: ZoneLevel,
  { locality = null, communes = [] }: { locality?: string | null; communes?: string[] } = {},
): ZoneMatch => ({
  id: Schema.decodeSync(ZoneId)(id),
  name: id,
  level,
  locality: locality === null ? null : { id: Schema.decodeSync(ZoneId)(locality), name: locality },
  parcelCount: 3,
  localityKey: locality,
  communeKeys: communes,
});

const resolved = (decision: ZoneDecision) =>
  decision._tag === "Resolved"
    ? [decision.match.id, decision.qualifier, decision.confidence]
    : decision._tag;

const ambiguous = (decision: ZoneDecision) =>
  decision._tag === "Ambiguous"
    ? [decision.candidates.map((c) => c.id), decision.qualifier]
    : decision._tag;

describe("resolveZone without a qualifier", () => {
  it("prefers the locality to a lieu-dit of the same name (Vaumarcus)", () => {
    const matches = [
      zone("lieu-dit vaumarcus", "lieu_dit", { locality: "vaumarcus" }),
      zone("locality vaumarcus", "locality", { communes: ["la grande beroche"] }),
    ];
    expect(resolved(resolveZone(matches, null))).toEqual(["locality vaumarcus", "none", "low"]);
  });

  it("returns the locality only when a commune has the same name (Cortaillod)", () => {
    const matches = [
      zone("commune cortaillod", "commune", { communes: ["cortaillod"] }),
      zone("locality cortaillod", "locality", { communes: ["cortaillod"] }),
    ];
    expect(resolved(resolveZone(matches, null))).toEqual(["locality cortaillod", "none", "low"]);
  });

  it("falls back to the commune, then to the lieu-dit", () => {
    const commune = zone("commune milvignes", "commune", { communes: ["milvignes"] });
    const lieu = zone("lieu-dit geboux", "lieu_dit", { locality: "auvernier" });
    expect(resolved(resolveZone([commune, lieu], null))).toEqual([
      "commune milvignes",
      "none",
      "low",
    ]);
    expect(resolved(resolveZone([lieu], null))).toEqual(["lieu-dit geboux", "none", "medium"]);
  });

  it("returns light candidates when one level holds several zones", () => {
    const matches = [
      zone("lieu-dit sagne A", "lieu_dit", { locality: "bevaix" }),
      zone("lieu-dit sagne B", "lieu_dit", { locality: "cortaillod" }),
    ];
    expect(ambiguous(resolveZone(matches, null))).toEqual([
      ["lieu-dit sagne A", "lieu-dit sagne B"],
      "none",
    ]);
  });

  it("finds nothing in an empty list", () => {
    expect(resolveZone([], null)).toEqual({ _tag: "NotFound" });
  });
});

describe("resolveZone with a qualifier", () => {
  const auvernier = zone("ruilleres auvernier", "lieu_dit", {
    locality: "auvernier",
    communes: ["milvignes"],
  });
  const bevaix = zone("ruilleres bevaix", "lieu_dit", {
    locality: "bevaix",
    communes: ["la grande beroche"],
  });

  it("picks the lieu-dit of the named locality", () => {
    expect(resolved(resolveZone([auvernier, bevaix], "auvernier"))).toEqual([
      "ruilleres auvernier",
      "matched",
      "medium",
    ]);
  });

  it("accepts the commune as qualifier (Les Ruillères, Milvignes)", () => {
    expect(resolved(resolveZone([auvernier, bevaix], "milvignes"))).toEqual([
      "ruilleres auvernier",
      "matched",
      "medium",
    ]);
  });

  it("prefers a qualified lieu-dit to a locality of the same name", () => {
    const matches = [
      zone("locality vaumarcus", "locality", { communes: ["la grande beroche"] }),
      zone("lieu-dit vaumarcus", "lieu_dit", { locality: "vaumarcus" }),
    ];
    expect(resolved(resolveZone(matches, "vaumarcus"))).toEqual([
      "lieu-dit vaumarcus",
      "matched",
      "medium",
    ]);
  });

  it("marks a qualifier that matched nothing and lowers the confidence", () => {
    // "Les Ruillères, Cortaillod": the only Les Ruillères is in Auvernier.
    expect(resolved(resolveZone([auvernier], "cortaillod"))).toEqual([
      "ruilleres auvernier",
      "ignored",
      "low",
    ]);
  });

  it("matches an area by its commune (Auvernier, Milvignes)", () => {
    const locality = zone("locality auvernier", "locality", { communes: ["milvignes"] });
    expect(resolved(resolveZone([locality], "milvignes"))).toEqual([
      "locality auvernier",
      "matched",
      "low",
    ]);
  });

  it("stays ambiguous, qualifier ignored, when it matches none of the candidates", () => {
    const decision = resolveZone([auvernier, bevaix], "neuchatel");
    expect(ambiguous(decision)).toEqual([["ruilleres auvernier", "ruilleres bevaix"], "ignored"]);
    // Each candidate carries the lowered confidence, kept after the user picks one.
    expect(decision._tag === "Ambiguous" && decision.candidates.map((c) => c.confidence)).toEqual([
      "low",
      "low",
    ]);
  });

  it("stays ambiguous, qualifier matched, when it matches several candidates", () => {
    const other = zone("ruilleres auvernier 2", "lieu_dit", { locality: "auvernier" });
    expect(ambiguous(resolveZone([auvernier, other, bevaix], "auvernier"))).toEqual([
      ["ruilleres auvernier", "ruilleres auvernier 2"],
      "matched",
    ]);
  });

  it("looks for a qualified match at every level before falling back", () => {
    // The locality does not match the qualifier, the commune of the same name does: the commune
    // wins, instead of the locality with the qualifier ignored.
    const locality = zone("locality x", "locality", { communes: ["other"] });
    const commune = zone("commune x", "commune", { communes: ["boudry"] });
    expect(resolved(resolveZone([locality, commune], "boudry"))).toEqual([
      "commune x",
      "matched",
      "low",
    ]);
  });
});

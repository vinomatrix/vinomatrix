import type { Confidence, QualifierUse, ZoneCandidate, ZoneLevel } from "../schema/Zone.ts";

// A zone whose normalized name equals the searched one, with the keys a qualifier is compared to.
// Keys are normalized by the database (normalize_place_name), the only implementation.
export type ZoneMatch = Omit<ZoneCandidate, "confidence"> & {
  readonly localityKey: string | null;
  readonly communeKeys: readonly string[];
};

// A match with the confidence of this resolution: the one place where confidence is decided.
export type RatedMatch = ZoneMatch & { readonly confidence: Confidence };

export type ZoneDecision =
  | {
      readonly _tag: "Resolved";
      readonly match: ZoneMatch;
      readonly qualifier: QualifierUse;
      readonly confidence: Confidence;
    }
  | {
      readonly _tag: "Ambiguous";
      readonly candidates: readonly RatedMatch[];
      readonly qualifier: QualifierUse;
    }
  | { readonly _tag: "NotFound" };

export const confidenceOf = (level: ZoneLevel): Confidence =>
  level === "lieu_dit" ? "medium" : "low";

// A qualified name points at a lieu-dit first: "Les Ruillères, Auvernier", and "Vaumarcus,
// Vaumarcus" is the field. Then an area whose commune matches: "Auvernier, Milvignes".
const QUALIFIED_ORDER: readonly ZoneLevel[] = ["lieu_dit", "locality", "commune"];
// Without a usable qualifier, an area before a field of the same name: "Vaumarcus" is the
// village, not the lieu-dit beside it (ADR 0004 amendment).
const UNQUALIFIED_ORDER: readonly ZoneLevel[] = ["locality", "commune", "lieu_dit"];

const matchesQualifier = (match: ZoneMatch, qualifierKey: string): boolean =>
  match.localityKey === qualifierKey || match.communeKeys.includes(qualifierKey);

// The matches of the first level, in `order`, that holds any.
const firstLevel = (
  matches: readonly ZoneMatch[],
  order: readonly ZoneLevel[],
): readonly ZoneMatch[] => {
  for (const level of order) {
    const atLevel = matches.filter((m) => m.level === level);
    if (atLevel.length > 0) return atLevel;
  }
  return [];
};

// A qualifier that matched nothing is not silently dropped: the answer says so, less sure.
const rate = (match: ZoneMatch, qualifier: QualifierUse): Confidence =>
  qualifier === "ignored" ? "low" : confidenceOf(match.level);

const decide = (matches: readonly ZoneMatch[], qualifier: QualifierUse): ZoneDecision => {
  const [only, ...others] = matches;
  if (only === undefined) return { _tag: "NotFound" };
  if (others.length > 0) {
    const candidates = matches.map((m) => ({ ...m, confidence: rate(m, qualifier) }));
    return { _tag: "Ambiguous", candidates, qualifier };
  }
  return { _tag: "Resolved", match: only, qualifier, confidence: rate(only, qualifier) };
};

// Pick the zone a label means among the zones sharing its normalized name. Only zones holding
// vineyard parcels are passed in. Pure: the rule is tested without a database.
export const resolveZone = (
  matches: readonly ZoneMatch[],
  qualifierKey: string | null,
): ZoneDecision => {
  if (qualifierKey === null) return decide(firstLevel(matches, UNQUALIFIED_ORDER), "none");
  // A match that agrees with the qualifier, at any level, before any fallback.
  const qualified = matches.filter((m) => matchesQualifier(m, qualifierKey));
  if (qualified.length > 0) return decide(firstLevel(qualified, QUALIFIED_ORDER), "matched");
  return decide(firstLevel(matches, UNQUALIFIED_ORDER), "ignored");
};

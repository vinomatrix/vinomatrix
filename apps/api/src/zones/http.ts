import { VinomatrixApi } from "@vinomatrix/domain/api";
import { ZoneNotFound } from "@vinomatrix/domain/schema";
import { resolveZone } from "@vinomatrix/domain/zones";
import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { ZoneRepo } from "./ZoneRepo.ts";

// Inbound adapter for the `zones` group: the repo finds zones by name, the pure rule of the
// domain decides (resolveZone), and only the chosen zone is loaded with its geometry.
export const ZonesHttp = HttpApiBuilder.group(
  VinomatrixApi,
  "zones",
  Effect.fn(function* (handlers) {
    const zones = yield* ZoneRepo;

    const zoneById = (id: Parameters<typeof zones.findById>[0], name: string) =>
      zones.findById(id).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(new ZoneNotFound({ name })),
            onSome: Effect.succeed,
          }),
        ),
      );

    return handlers
      .handle(
        "resolve",
        Effect.fn(function* ({ query }) {
          const { qualifierKey, matches } = yield* zones.matches(query.name, query.qualifier);
          const decision = resolveZone(matches, qualifierKey);
          switch (decision._tag) {
            case "NotFound":
              return yield* new ZoneNotFound({ name: query.name });
            case "Ambiguous":
              return {
                _tag: "Ambiguous" as const,
                candidates: decision.candidates.map(
                  ({ id, name, level, locality, parcelCount }) => ({
                    id,
                    name,
                    level,
                    locality,
                    parcelCount,
                  }),
                ),
                qualifier: decision.qualifier,
              };
            case "Resolved": {
              const zone = yield* zoneById(decision.match.id, query.name);
              return {
                _tag: "Resolved" as const,
                // The rule may lower the confidence (qualifier that matched nothing).
                zone: { ...zone, confidence: decision.confidence },
                qualifier: decision.qualifier,
              };
            }
          }
        }),
      )
      .handle("get", ({ params }) => zoneById(params.id, params.id));
  }),
);

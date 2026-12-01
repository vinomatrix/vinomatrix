import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { GFV_START_DAY, stageDate } from "./stageDate.ts";
import { year2022 } from "./testing/year2022.ts";
import { VERAISON_GFV, type Variety } from "./varieties.ts";

const veraison = (variety: Variety): string =>
  Option.getOrThrow(
    stageDate(
      year2022(() => 10),
      VERAISON_GFV[variety],
      GFV_START_DAY,
    ),
  );

describe("VERAISON_GFV", () => {
  it("orders varieties from early to late in the same climate", () => {
    // ISO dates compare as strings.
    expect(veraison("garanoir") < veraison("chasselas")).toBe(true);
    expect(veraison("chasselas") < veraison("pinotNoir")).toBe(true);
    expect(veraison("pinotNoir") < veraison("chardonnay")).toBe(true);
  });
});

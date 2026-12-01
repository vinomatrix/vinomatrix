import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { GFV_START_DAY, stageDate } from "./stageDate.ts";
import { year2022 } from "./testing/year2022.ts";

// Chasselas veraison (docs/DECODER.md §2).
const CHASSELAS_VERAISON = 2374;

describe("stageDate", () => {
  it("reaches the threshold on the first day the heat sum gets there", () => {
    // 10 °C a day: 2370 after 237 days, 2380 after 238, so day 60 + 237 = 297.
    const days = year2022(() => 10);
    expect(Option.getOrNull(stageDate(days, CHASSELAS_VERAISON, GFV_START_DAY))).toBe("2022-10-24");
  });

  it("ignores the days before the start day", () => {
    // A hot January and February must not count.
    const days = year2022((day) => (day < GFV_START_DAY ? 30 : 10));
    expect(Option.getOrNull(stageDate(days, CHASSELAS_VERAISON, GFV_START_DAY))).toBe("2022-10-24");
  });

  it("counts days below 0 °C as zero, not as negative heat", () => {
    // 40 frozen days from day 60 delay the stage by 40 days: day 337.
    const days = year2022((day) => (day < GFV_START_DAY + 40 ? -5 : 10));
    expect(Option.getOrNull(stageDate(days, CHASSELAS_VERAISON, GFV_START_DAY))).toBe("2022-12-03");
  });

  it("is none when the season ends before the threshold", () => {
    // 5 °C from day 60 to 365: 306 * 5 = 1530, below 2374.
    const days = year2022(() => 5);
    expect(Option.isNone(stageDate(days, CHASSELAS_VERAISON, GFV_START_DAY))).toBe(true);
  });
});

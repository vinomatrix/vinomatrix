import { describe, expect, it } from "vitest";
import { localTemperature } from "./localTemperature.ts";

describe("localTemperature", () => {
  it("keeps the station temperature at the station altitude", () => {
    expect(localTemperature(15, 485, 485)).toBeCloseTo(15);
  });

  it("is colder above the station", () => {
    // 100 m above the station: 15 - 0.65
    expect(localTemperature(15, 485, 585)).toBeCloseTo(14.35);
  });

  it("is warmer below the station", () => {
    // 55 m below, e.g. Cressier (430 m): 15 + 0.55 * 0.65
    expect(localTemperature(15, 485, 430)).toBeCloseTo(15.3575);
  });
});

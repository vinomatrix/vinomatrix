import { describe, expect, it } from "vitest";
import { dayOfYear } from "./dayOfYear.ts";

describe("dayOfYear", () => {
  it.each([
    ["first day of the year", "2022-01-01", 1],
    ["GFV start in a common year", "2022-03-01", 60],
    ["29 February in a leap year", "2024-02-29", 60],
    ["1 March in a leap year", "2024-03-01", 61],
    ["last day of a common year", "2022-12-31", 365],
  ])("%s: %s is day %i", (_label, isoDate, expected) => {
    expect(dayOfYear(isoDate)).toBe(expected);
  });
});

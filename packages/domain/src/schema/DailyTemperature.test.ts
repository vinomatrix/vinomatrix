import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { DailySeries, DailyTemperature } from "./DailyTemperature.ts";

describe("DailyTemperature", () => {
  const isDay = Schema.is(DailyTemperature);

  it("accepts an ISO date and a finite temperature", () => {
    expect(isDay({ date: "2022-03-01", tmean: -2.5 })).toBe(true);
  });

  it.each([
    ["a missing temperature", { date: "2022-03-01", tmean: null }],
    ["NaN", { date: "2022-03-01", tmean: Number.NaN }],
    ["a Swiss date format", { date: "01.03.2022", tmean: 10 }],
  ])("rejects %s", (_, input) => {
    expect(isDay(input)).toBe(false);
  });
});

describe("DailySeries", () => {
  const isSeries = Schema.is(DailySeries);

  it("accepts consecutive days, across a month end", () => {
    const days = ["2022-02-27", "2022-02-28", "2022-03-01"].map((date) => ({ date, tmean: 10 }));
    expect(isSeries(days)).toBe(true);
  });

  it("accepts consecutive days, across a year end", () => {
    const days = ["2022-12-31", "2023-01-01"].map((date) => ({ date, tmean: 10 }));
    expect(isSeries(days)).toBe(true);
  });

  it("rejects a missing day", () => {
    const days = ["2022-03-01", "2022-03-03"].map((date) => ({ date, tmean: 10 }));
    expect(isSeries(days)).toBe(false);
  });

  it("rejects the same day of the next year", () => {
    const days = ["2022-03-01", "2023-03-02"].map((date) => ({ date, tmean: 10 }));
    expect(isSeries(days)).toBe(false);
  });

  it("rejects days out of order", () => {
    const days = ["2022-03-02", "2022-03-01"].map((date) => ({ date, tmean: 10 }));
    expect(isSeries(days)).toBe(false);
  });
});

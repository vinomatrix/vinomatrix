import { Option } from "effect";
import type { DailyTemperature } from "../schema/DailyTemperature.ts";
import { dayOfYear } from "./dayOfYear.ts";

// Day of year the heat sum starts from (docs/DECODER.md §2): 1 March for GFV, 1 April for GSR.
export const GFV_START_DAY = 60;
export const GSR_START_DAY = 91;

// Date on which the heat sum of max(0, tmean), counted from startDay, first reaches threshold.
// None when the season ends before the threshold is reached.
// Expects one entry per day, in date order: a missing day would undercount heat.
export const stageDate = (
  days: readonly DailyTemperature[],
  threshold: number,
  startDay: number,
): Option.Option<string> => {
  let heatSum = 0;
  for (const { date, tmean } of days) {
    if (dayOfYear(date) < startDay) continue;
    heatSum += Math.max(0, tmean);
    if (heatSum >= threshold) return Option.some(date);
  }
  return Option.none();
};

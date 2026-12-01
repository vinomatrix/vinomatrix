import type { DailyTemperature } from "../../schema/DailyTemperature.ts";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// One temperature per day of 2022 (a common year), chosen by day of year. Test helper.
export const year2022 = (tmean: (day: number) => number): readonly DailyTemperature[] =>
  Array.from({ length: 365 }, (_, i) => ({
    date: new Date(Date.UTC(2022, 0, 1) + i * MS_PER_DAY).toISOString().slice(0, 10),
    tmean: tmean(i + 1),
  }));

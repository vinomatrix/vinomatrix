import { Schema } from "effect";
import { MS_PER_DAY } from "../phenology/dayOfYear.ts";

// Calendar date as "YYYY-MM-DD".
export const IsoDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));

// Mean air temperature of one day at the parcel (°C). Finite rejects null, NaN and Infinity.
export const DailyTemperature = Schema.Struct({
  date: IsoDate,
  tmean: Schema.Finite,
});
export type DailyTemperature = typeof DailyTemperature.Type;

// One entry per day, in date order, without gaps: a missing day would make heat sums too low,
// silently (docs/DECODER.md §2).
export const DailySeries = Schema.Array(DailyTemperature).check(
  Schema.makeFilter((days) => {
    let previous: DailyTemperature | undefined;
    for (const day of days) {
      // ISO dates parse as UTC, so consecutive days are exactly MS_PER_DAY apart, year end included.
      if (
        previous !== undefined &&
        Date.parse(day.date) - Date.parse(previous.date) !== MS_PER_DAY
      ) {
        return `missing day or wrong order after ${previous.date}`;
      }
      previous = day;
    }
    return true;
  }),
);

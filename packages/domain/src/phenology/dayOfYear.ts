export const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Day of the year of an ISO date: 1 January = 1. Leap years count 29 February,
// so day 60 is 1 March in common years and 29 February in leap years (docs/DECODER.md §2).
// UTC on both ends, so a daylight-saving change cannot shift the difference by an hour.
export const dayOfYear = (isoDate: string): number => {
  const [year = NaN, month = NaN, day = NaN] = isoDate.split("-").map(Number);
  return (Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / MS_PER_DAY + 1;
};

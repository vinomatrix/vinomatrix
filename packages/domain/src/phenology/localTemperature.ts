// Air temperature drop with altitude: 0.65 °C per 100 m (docs/DECODER.md §3.1, van Leeuwen et al. 2019).
export const LAPSE_RATE = 0.0065; // °C per m

// Station temperature corrected to the parcel altitude.
export const localTemperature = (
  stationTemp: number,
  stationAlt: number,
  localAlt: number,
): number => stationTemp - LAPSE_RATE * (localAlt - stationAlt);

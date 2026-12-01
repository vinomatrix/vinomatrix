// GFV veraison threshold F* per variety (°C·day above 0 °C from day 60), [Parker2013] Tables 1–2.
// See docs/DECODER.md §2. Early to late.
// Pinot noir "Cortaillod" (2466) is left out: model efficiency below zero on its 9 observations.
export const VERAISON_GFV = {
  garanoir: 2286, // indicative: 9 observations, one site
  chasselas: 2374,
  gamaret: 2406, // indicative: 9 observations, one site
  pinotGris: 2472,
  gewurztraminer: 2510,
  pinotNoir: 2511,
  sauvignonBlanc: 2528,
  gamay: 2533,
  chardonnay: 2547,
  merlot: 2636,
} as const;

export type Variety = keyof typeof VERAISON_GFV;

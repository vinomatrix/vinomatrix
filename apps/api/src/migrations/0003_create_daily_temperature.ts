import { Effect } from "effect";
import { SqlClient } from "effect/sql";

// Daily mean air temperature per MeteoSwiss station, loaded by tools/pipeline (load_daily_temperature).
// Input of the GFV phenology (docs/DECODER.md §2); the altitude correction happens downstream.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE daily_temperature (
      station text NOT NULL,
      day date NOT NULL,
      tmean real NOT NULL,
      loaded_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (station, day)
    )
  `;
  yield* sql`COMMENT ON COLUMN daily_temperature.tmean IS 'MeteoSwiss tre200d0: air temperature 2 m above ground, daily mean, °C'`;
});

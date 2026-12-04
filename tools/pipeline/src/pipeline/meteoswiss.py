"""MeteoSwiss daily temperatures, station Neuchâtel (NEU), open data (CC BY). See docs/DATA.md."""

import csv
import io
import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from itertools import pairwise
from pathlib import Path
from typing import Any

import psycopg

from pipeline.context import Context

log = logging.getLogger(__name__)

STATION = "NEU"
BASE_URL = "https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn"
# "historical" ends on 31 December of last year and barely changes; "recent" grows every day.
# Each January MeteoSwiss moves last year from "recent" into "historical" and "recent" restarts.
PERIODS = ("historical", "recent")
# Air temperature 2 m above ground, daily mean (°C), from ogd-smn_meta_parameters.csv.
TMEAN_COLUMN = "tre200d0"
ONE_DAY = timedelta(days=1)
# How late MeteoSwiss may publish a day; an older gap is a real hole, not a delay.
LATE_PUBLICATION = timedelta(days=10)


@dataclass(frozen=True)
class DailyRow:
    station: str
    day: date
    tmean: float


def parse_daily(text: str) -> list[DailyRow]:
    """Rows of a MeteoSwiss daily CSV: `;`-separated, dates as `dd.mm.yyyy HH:MM`.

    Days without a mean temperature are left out; `find_gaps` reports them.
    """
    rows: list[DailyRow] = []
    for row in csv.DictReader(io.StringIO(text), delimiter=";"):
        if not row[TMEAN_COLUMN]:
            continue
        # Explicit format: a guessing parser would read 01.03 as 3 January.
        day = datetime.strptime(row["reference_timestamp"], "%d.%m.%Y %H:%M").date()
        rows.append(DailyRow(row["station_abbr"], day, float(row[TMEAN_COLUMN])))
    return rows


def find_gaps(rows: list[DailyRow]) -> list[tuple[date, date]]:
    """Pairs of consecutive rows that are not one day apart: missing days, or wrong order.

    Same rule as the domain `DailySeries` schema; a gap makes heat sums too low, silently.
    """
    return [
        (previous.day, current.day)
        for previous, current in pairwise(rows)
        if current.day - previous.day != ONE_DAY
    ]


def is_stale(last_day: date | None, today: date) -> bool:
    """True when "historical" does not reach 31 December of last year, or holds no day.

    Checked on the content, not the file date: MeteoSwiss may switch years some days after
    1 January, and a file downloaded before the switch must be downloaded again.
    """
    return last_day is None or last_day < date(today.year - 1, 12, 31)


def check_complete(rows: list[DailyRow], today: date) -> list[tuple[date, date]]:
    """Gaps of `rows`; raises when one cannot be a late publication by MeteoSwiss.

    A gap whose first missing day, or a series whose last day, is more than LATE_PUBLICATION
    before today is a real hole: heat sums over it would be too low, silently. The first
    missing day, not the end of the gap: a stale "historical" next to a fresh "recent" leaves
    a gap of a whole year that ends today.
    """
    if not rows:
        raise RuntimeError(f"no {STATION} daily temperature in the cached files")
    oldest_allowed = today - LATE_PUBLICATION
    gaps = find_gaps(rows)
    for before, after in gaps:
        if before + ONE_DAY < oldest_allowed:
            raise RuntimeError(
                f"{STATION} daily temperatures missing from {before + ONE_DAY} to {after - ONE_DAY}"
            )
    if rows[-1].day < oldest_allowed:
        raise RuntimeError(f"{STATION} daily temperatures stop on {rows[-1].day}")
    return gaps


def cache_file(period: str) -> str:
    return f"ogd-smn_{STATION.lower()}_d_{period}.csv"


def file_url(period: str) -> str:
    return f"{BASE_URL}/{STATION.lower()}/{cache_file(period)}"


def fetch_meteoswiss(ctx: Context) -> list[Path]:
    """Download the daily CSVs into the cache: "recent" on every run, "historical" when stale."""
    ctx.cache_dir.mkdir(parents=True, exist_ok=True)
    targets: list[Path] = []
    for period in PERIODS:
        target = ctx.cache_dir / cache_file(period)
        targets.append(target)
        if period == "historical" and target.exists() and not ctx.refresh:
            cached = parse_daily(target.read_text("latin-1"))
            last_day = cached[-1].day if cached else None
            if not is_stale(last_day, ctx.today()):
                log.info("cached: %s (use --refresh to download again)", target)
                continue
            log.info("%s ends on %s, downloading again", target.name, last_day)
        # Raw bytes, still Latin-1: decoded at load time. Written aside first so a failed
        # download never leaves a truncated file in the cache.
        partial = target.with_suffix(".partial")
        partial.write_bytes(ctx.http_get(file_url(period), {}))
        partial.replace(target)
        log.info("downloaded %s", target)
    return targets


# Rows go through COPY into a staging table, then one upsert: 59 000 single INSERTs would be slow.
UPSERT = """
    INSERT INTO daily_temperature (station, day, tmean)
    SELECT station, day, tmean FROM daily_temperature_staging
    ON CONFLICT (station, day) DO UPDATE SET
        tmean = EXCLUDED.tmean,
        loaded_at = now()
    WHERE daily_temperature.tmean IS DISTINCT FROM EXCLUDED.tmean
"""


@dataclass(frozen=True)
class TemperatureLoadResult:
    changed: int
    total: int
    gaps: list[tuple[date, date]]


def merge(*files: list[DailyRow]) -> list[DailyRow]:
    """One row per station and day, in date order; a later file wins where files overlap."""
    by_key = {(row.station, row.day): row for rows in files for row in rows}
    return sorted(by_key.values(), key=lambda row: (row.station, row.day))


def load_temperatures_into(
    conn: psycopg.Connection[Any], rows: list[DailyRow]
) -> TemperatureLoadResult:
    """Upsert `rows` into `daily_temperature` inside the caller's transaction."""
    with conn.cursor() as cur:
        cur.execute(
            """
            CREATE TEMP TABLE daily_temperature_staging (
                station text NOT NULL,
                day date NOT NULL,
                tmean real NOT NULL
            ) ON COMMIT DROP
            """
        )
        with cur.copy("COPY daily_temperature_staging (station, day, tmean) FROM STDIN") as copy:
            for row in rows:
                copy.write_row((row.station, row.day, row.tmean))
        cur.execute(UPSERT)
        changed = cur.rowcount
        cur.execute("DROP TABLE daily_temperature_staging")
        cur.execute("SELECT count(*) FROM daily_temperature")
        count = cur.fetchone()
    return TemperatureLoadResult(
        changed=changed, total=count[0] if count else 0, gaps=find_gaps(rows)
    )


def load_daily_temperature(ctx: Context) -> TemperatureLoadResult:
    sources = [ctx.cache_dir / cache_file(period) for period in PERIODS]
    for source in sources:
        if not source.exists():
            raise FileNotFoundError(f"{source} is missing; run fetch_meteoswiss first")
    url = ctx.env.get("DATABASE_URL")
    if not url:
        raise RuntimeError("Set DATABASE_URL in .env (see .env.example)")

    rows = merge(*(parse_daily(source.read_text("latin-1")) for source in sources))
    # Before connecting: incomplete data never reaches the database.
    gaps = check_complete(rows, ctx.today())
    # Reported, not fixed: the next run fills days MeteoSwiss publishes late.
    for before, after in gaps:
        log.warning("gap in %s daily temperatures: %s to %s", STATION, before, after)
    try:
        with psycopg.connect(url) as conn:
            result = load_temperatures_into(conn, rows)
    except psycopg.errors.UndefinedTable as error:
        raise RuntimeError(
            "Table `daily_temperature` does not exist; run `pnpm db:migrate`"
        ) from error

    log.info(
        "%d days changed, %d in table `daily_temperature` (%s to %s)",
        result.changed,
        result.total,
        rows[0].day,
        rows[-1].day,
    )
    return result

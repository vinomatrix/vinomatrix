"""Pipeline steps. Each step is `step_x(ctx) -> None` and safe to re-run."""

from collections.abc import Callable
from dataclasses import dataclass

from pipeline.context import Context
from pipeline.land_use import fetch_land_use
from pipeline.load import load_parcels
from pipeline.meteoswiss import fetch_meteoswiss, load_daily_temperature
from pipeline.parcels import fetch_parcels
from pipeline.planted_share import load_planted_share
from pipeline.zones import fetch_zones
from pipeline.zones_load import attach_parcels, load_zones


@dataclass(frozen=True)
class Step:
    name: str
    description: str
    run: Callable[[Context], None]


def step_fetch_parcels(ctx: Context) -> None:
    fetch_parcels(ctx)


def step_load_parcels(ctx: Context) -> None:
    load_parcels(ctx)


def step_fetch_land_use(ctx: Context) -> None:
    fetch_land_use(ctx)


def step_load_planted_share(ctx: Context) -> None:
    load_planted_share(ctx)


def step_fetch_meteoswiss(ctx: Context) -> None:
    fetch_meteoswiss(ctx)


def step_load_daily_temperature(ctx: Context) -> None:
    load_daily_temperature(ctx)


def step_fetch_zones(ctx: Context) -> None:
    fetch_zones(ctx)


def step_load_zones(ctx: Context) -> None:
    load_zones(ctx)


def step_attach_parcels(ctx: Context) -> None:
    attach_parcels(ctx)


STEPS: list[Step] = [
    Step(
        "fetch_parcels",
        "Fetch NE vineyard parcels from geodienste.ch WFS → GeoJSON (EPSG:2056)",
        step_fetch_parcels,
    ),
    Step(
        "load_parcels",
        "Upsert parcels into PostGIS table `parcel`",
        step_load_parcels,
    ),
    Step(
        "fetch_land_use",
        "Fetch NE vine land use (codes 701, 717) from geodienste.ch WFS → GeoJSON (EPSG:2056)",
        step_fetch_land_use,
    ),
    Step(
        "load_planted_share",
        "Set parcel.planted_share = area(parcel ∩ vines) / area(parcel)",
        step_load_planted_share,
    ),
    Step(
        "fetch_meteoswiss",
        "Fetch MeteoSwiss daily temperatures, station NEU (historical once, recent always) → CSV",
        step_fetch_meteoswiss,
    ),
    Step(
        "load_daily_temperature",
        "Upsert NEU daily mean temperatures into PostGIS table `daily_temperature`; log gaps",
        step_load_daily_temperature,
    ),
    Step(
        "fetch_zones",
        "Fetch swisstopo localities (identify API), communes (GeoPackage), lieux-dits (CSV)",
        step_fetch_zones,
    ),
    Step(
        "load_zones",
        "Upsert localities, communes and lieux-dits into PostGIS table `zone`",
        step_load_zones,
    ),
    # After load_parcels and load_zones: attachments follow any change of either, every sync.
    Step(
        "attach_parcels",
        "Set each parcel's commune, locality and nearest lieu-dit (within 500 m)",
        step_attach_parcels,
    ),
]

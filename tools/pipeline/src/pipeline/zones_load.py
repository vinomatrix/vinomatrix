"""Load cached zones into PostGIS table `zone`, then attach every parcel to its zones (ADR 0004).

Tables come from apps/api migration 0004_create_zone. Geometry stays in EPSG:2056.
"""

import csv
import io
import json
import logging
import sqlite3
import tempfile
import zipfile
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg

from pipeline.context import Context
from pipeline.parcels import CACHE_FILE as PARCELS_FILE
from pipeline.zones import COMMUNES_FILE, LOCALITIES_FILE, NAMES_FILE, Bbox, vineyard_bbox

log = logging.getLogger(__name__)

NE_CANTON_NUMBER = 24
LIEU_DIT_KINDS = ("Flurname swisstopo", "Lokalname swisstopo")
# Beyond this distance a parcel belongs to its locality only (ADR 0004 amendment).
MAX_LIEU_DIT_DISTANCE_M = 500

# GeoPackage geometry header: "GP", version, flags, srs id, then an envelope whose size the
# flags give (bits 1-3), then standard WKB. http://www.geopackage.org/spec/#gpb_format
GPKG_HEADER = 8
GPKG_ENVELOPE_BYTES = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}


@dataclass(frozen=True)
class Locality:
    id: str
    name: str
    geojson: str


@dataclass(frozen=True)
class Commune:
    id: str
    name: str
    wkb: bytes


@dataclass(frozen=True)
class LieuDit:
    id: str
    name: str
    x: float
    y: float


@dataclass(frozen=True)
class ZoneLoadResult:
    localities: int
    communes: int
    lieux_dits: int
    deleted: int


@dataclass(frozen=True)
class AttachResult:
    parcels: int
    with_commune: int
    with_locality: int
    with_lieu_dit: int


def gpkg_wkb(blob: bytes) -> bytes:
    """Standard WKB inside a GeoPackage geometry blob."""
    if blob[:2] != b"GP":
        raise ValueError("not a GeoPackage geometry")
    envelope = (blob[3] >> 1) & 0b111
    return blob[GPKG_HEADER + GPKG_ENVELOPE_BYTES[envelope] :]


def parse_localities(collection: dict[str, Any]) -> list[Locality]:
    """Localities from the identify API: one per postcode and extra digit (Auvernier 2012-00)."""
    return [
        Locality(
            id=f"locality:{f['properties']['plz']}-{f['properties']['zusziff']}",
            name=f["properties"]["langtext"],
            geojson=json.dumps(f["geometry"]),
        )
        for f in collection["features"]
    ]


def read_communes(gpkg: Path) -> list[Commune]:
    """Current political communes of canton Neuchâtel; lake areas are left out."""
    # closing(): `with sqlite3.connect()` only commits, it leaves the file open, and Windows
    # cannot delete an open file (the temporary GeoPackage).
    with closing(sqlite3.connect(gpkg)) as db:
        rows = db.execute(
            "SELECT bfs_nummer, name, geom FROM tlm_hoheitsgebiet"
            " WHERE kantonsnummer = ? AND objektart = 'Gemeindegebiet'",
            (NE_CANTON_NUMBER,),
        ).fetchall()
    return [Commune(f"commune:{bfs}", name, gpkg_wkb(geom)) for bfs, name, geom in rows]


def parse_lieux_dits(text: str, bbox: Bbox) -> list[LieuDit]:
    """Lieux-dits of swissNAMES3D_PKT.csv inside `bbox`."""
    xmin, ymin, xmax, ymax = bbox
    lieux: list[LieuDit] = []
    for row in csv.DictReader(io.StringIO(text), delimiter=";"):
        if row["OBJEKTART"] not in LIEU_DIT_KINDS:
            continue
        x, y = float(row["E"]), float(row["N"])
        if xmin <= x <= xmax and ymin <= y <= ymax:
            lieux.append(LieuDit(f"lieu_dit:{row['UUID'].strip('{}')}", row["NAME"], x, y))
    return lieux


UPSERT = """
    INSERT INTO zone (id, level, name, geom)
    SELECT id, level, name, geom FROM zone_staging
    ON CONFLICT (id) DO UPDATE SET
        level = EXCLUDED.level,
        name = EXCLUDED.name,
        geom = EXCLUDED.geom,
        loaded_at = now()
"""

# The locality of a lieu-dit is the one containing its point.
LIEU_DIT_LOCALITY = """
    UPDATE zone l SET locality_id = (
        SELECT z.id FROM zone z
        WHERE z.level = 'locality' AND ST_Intersects(z.geom, l.geom)
        ORDER BY z.id LIMIT 1
    )
    WHERE l.level = 'lieu_dit'
"""


def load_zones_into(
    conn: psycopg.Connection[Any],
    localities: list[Locality],
    communes: list[Commune],
    lieux: list[LieuDit],
) -> ZoneLoadResult:
    """Make `zone` match the given zones inside the caller's transaction."""
    with conn.cursor() as cur:
        cur.execute(
            """
            CREATE TEMP TABLE zone_staging (
                id text NOT NULL,
                level text NOT NULL,
                name text NOT NULL,
                geom geometry(Geometry, 2056) NOT NULL
            ) ON COMMIT DROP
            """
        )
        cur.executemany(
            "INSERT INTO zone_staging"
            " VALUES (%s, 'locality', %s, ST_SetSRID(ST_GeomFromGeoJSON(%s), 2056))",
            [(z.id, z.name, z.geojson) for z in localities],
        )
        # swissBOUNDARIES3D carries heights; zones are compared in 2D.
        cur.executemany(
            "INSERT INTO zone_staging"
            " VALUES (%s, 'commune', %s, ST_Force2D(ST_GeomFromWKB(%s, 2056)))",
            [(z.id, z.name, z.wkb) for z in communes],
        )
        cur.executemany(
            "INSERT INTO zone_staging"
            " VALUES (%s, 'lieu_dit', %s, ST_SetSRID(ST_MakePoint(%s, %s), 2056))",
            [(z.id, z.name, z.x, z.y) for z in lieux],
        )
        cur.execute(UPSERT)
        # Zones gone from the source disappear too; parcels pointing at them get NULL (FK).
        cur.execute(
            "DELETE FROM zone z WHERE NOT EXISTS (SELECT 1 FROM zone_staging s WHERE s.id = z.id)"
        )
        deleted = cur.rowcount
        cur.execute("DROP TABLE zone_staging")
        cur.execute(LIEU_DIT_LOCALITY)
    return ZoneLoadResult(len(localities), len(communes), len(lieux), deleted)


ATTACH_AREAS = """
    UPDATE parcel p SET
        commune_id = (
            SELECT z.id FROM zone z
            WHERE z.level = 'commune' AND ST_Intersects(z.geom, ST_PointOnSurface(p.geom))
            ORDER BY z.id LIMIT 1
        ),
        locality_id = (
            SELECT z.id FROM zone z
            WHERE z.level = 'locality' AND ST_Intersects(z.geom, ST_PointOnSurface(p.geom))
            ORDER BY z.id LIMIT 1
        )
"""

# Nearest lieu-dit of the parcel's locality; distance from the point to the parcel's edge,
# 0 when the point lies inside. ST_DWithin narrows with the index, <-> orders by distance.
ATTACH_LIEU_DIT = """
    UPDATE parcel p SET lieu_dit_id = (
        SELECT z.id FROM zone z
        WHERE z.level = 'lieu_dit'
          AND z.locality_id = p.locality_id
          AND ST_DWithin(z.geom, p.geom, %(max_distance)s)
        ORDER BY z.geom <-> p.geom, z.id
        LIMIT 1
    )
"""

COUNTS = """
    SELECT count(*), count(commune_id), count(locality_id), count(lieu_dit_id) FROM parcel
"""


def attach_parcels_into(
    conn: psycopg.Connection[Any], max_distance: float = MAX_LIEU_DIT_DISTANCE_M
) -> AttachResult:
    """Recompute every parcel's commune, locality and lieu-dit inside the caller's transaction."""
    with conn.cursor() as cur:
        cur.execute(ATTACH_AREAS)
        cur.execute(ATTACH_LIEU_DIT, {"max_distance": max_distance})
        cur.execute(COUNTS)
        row = cur.fetchone()
    assert row
    return AttachResult(*row)


def database_url(ctx: Context) -> str:
    url = ctx.env.get("DATABASE_URL")
    if not url:
        raise RuntimeError("Set DATABASE_URL in .env (see .env.example)")
    return url


def load_zones(ctx: Context) -> ZoneLoadResult:
    sources = [ctx.cache_dir / name for name in (PARCELS_FILE, LOCALITIES_FILE, COMMUNES_FILE)]
    sources.append(ctx.cache_dir / NAMES_FILE)
    for source in sources:
        if not source.exists():
            raise FileNotFoundError(f"{source} is missing; run fetch_parcels and fetch_zones first")
    parcels, localities_file, communes_zip, names_zip = sources

    bbox = vineyard_bbox(json.loads(parcels.read_text("utf-8"))["features"])
    localities = parse_localities(json.loads(localities_file.read_text("utf-8")))
    # SQLite cannot open a file inside a zip: extract the GeoPackage to a temporary folder.
    with zipfile.ZipFile(communes_zip) as archive, tempfile.TemporaryDirectory() as tmp:
        member = next(n for n in archive.namelist() if n.endswith(".gpkg"))
        communes = read_communes(Path(archive.extract(member, tmp)))
    with zipfile.ZipFile(names_zip) as archive:
        member = next(n for n in archive.namelist() if n.endswith("_PKT.csv"))
        lieux = parse_lieux_dits(archive.read(member).decode("utf-8-sig"), bbox)

    try:
        with psycopg.connect(database_url(ctx)) as conn:
            result = load_zones_into(conn, localities, communes, lieux)
    except psycopg.errors.UndefinedTable as error:
        raise RuntimeError("Table `zone` does not exist; run `pnpm db:migrate`") from error
    log.info(
        "%d localities, %d communes, %d lieux-dits in table `zone` (%d removed)",
        result.localities,
        result.communes,
        result.lieux_dits,
        result.deleted,
    )
    return result


def attach_parcels(ctx: Context) -> AttachResult:
    with psycopg.connect(database_url(ctx)) as conn:
        result = attach_parcels_into(conn)
    log.info(
        "%d parcels: %d with a commune, %d with a locality, %d with a lieu-dit within %d m",
        result.parcels,
        result.with_commune,
        result.with_locality,
        result.with_lieu_dit,
        MAX_LIEU_DIT_DISTANCE_M,
    )
    # Every parcel lies in Neuchâtel: a parcel without commune or locality is a data problem.
    if result.with_commune < result.parcels or result.with_locality < result.parcels:
        log.warning("some parcels have no commune or locality; check the zone sources")
    return result

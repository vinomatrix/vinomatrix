"""Integration tests against a migrated PostGIS. Each test rolls back, so local data is untouched.

Run with `DATABASE_URL` set after `pnpm db:up && pnpm db:migrate`; skipped otherwise (CI for now).

Map of the fixtures (EPSG:2056, 1 km squares, parcels 10 m):

    x  2560000        2561000        2562000
       | locality A    | locality B    |      both in commune C
       | P1 ⊃ L1       | P3  L2        |
       |           P2  |               |
"""

import json
import os
import struct
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest

from pipeline.load import load_into
from pipeline.zones_load import (
    Commune,
    LieuDit,
    Locality,
    attach_parcels_into,
    load_zones_into,
)

DATABASE_URL = os.environ.get("DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE_URL, reason="needs DATABASE_URL and a migrated DB")

Y = 1200000


def ring(x: float, y: float, size: float) -> list[list[float]]:
    return [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]


def parcel(source_id: str, x: float, y: float = Y + 100) -> dict[str, Any]:
    return {
        "type": "Feature",
        "properties": {"identificateur": source_id, "surface_m2": 100},
        "geometry": {"type": "Polygon", "coordinates": [ring(x, y, 10)]},
    }


def locality(code: str, x: float) -> Locality:
    geometry = {"type": "MultiPolygon", "coordinates": [[ring(x, Y, 1000)]]}
    return Locality(f"locality:{code}", f"Locality {code}", json.dumps(geometry))


def commune() -> Commune:
    points = ring(2560000, Y, 2000)
    wkb = struct.pack("<BIII", 1, 3, 1, len(points))
    wkb += b"".join(struct.pack("<dd", x, y) for x, y in points)
    return Commune("commune:C", "Commune C", wkb)


LOCALITIES = [locality("A", 2560000), locality("B", 2561000)]
L1 = LieuDit("lieu_dit:L1", "Les Ruillères", 2560105, Y + 105)  # inside P1
L2 = LieuDit("lieu_dit:L2", "Clos du Village", 2561050, Y + 100)  # locality B


@pytest.fixture
def conn() -> Iterator[psycopg.Connection[Any]]:
    assert DATABASE_URL
    with psycopg.connect(DATABASE_URL) as connection:
        connection.execute("DELETE FROM parcel")
        connection.execute("DELETE FROM zone")
        yield connection
        connection.rollback()


def attachments(conn: psycopg.Connection[Any]) -> dict[str, tuple[Any, ...]]:
    rows = conn.execute(
        "SELECT source_id, commune_id, locality_id, lieu_dit_id FROM parcel ORDER BY source_id"
    ).fetchall()
    return {row[0]: row[1:] for row in rows}


def test_loads_the_three_levels_and_the_locality_of_each_lieu_dit(
    conn: psycopg.Connection[Any],
) -> None:
    result = load_zones_into(conn, LOCALITIES, [commune()], [L1, L2])

    assert (result.localities, result.communes, result.lieux_dits) == (2, 1, 2)
    rows = conn.execute(
        "SELECT id, level, name_norm, locality_id, ST_SRID(geom) FROM zone ORDER BY id"
    ).fetchall()
    assert rows == [
        ("commune:C", "commune", "commune c", None, 2056),
        ("lieu_dit:L1", "lieu_dit", "les ruilleres", "locality:A", 2056),
        ("lieu_dit:L2", "lieu_dit", "clos du village", "locality:B", 2056),
        ("locality:A", "locality", "locality a", None, 2056),
        ("locality:B", "locality", "locality b", None, 2056),
    ]


def test_attaches_each_parcel_to_its_areas_and_nearest_lieu_dit(
    conn: psycopg.Connection[Any],
) -> None:
    load_into(conn, [parcel("P1", 2560100), parcel("P2", 2560900), parcel("P3", 2561100)])
    load_zones_into(conn, LOCALITIES, [commune()], [L1, L2])

    result = attach_parcels_into(conn, max_distance=500)

    assert attachments(conn) == {
        # L1 lies inside P1: distance 0.
        "P1": ("commune:C", "locality:A", "lieu_dit:L1"),
        # L2 is only 140 m away but in locality B; L1 is 750 m away, beyond 500 m.
        "P2": ("commune:C", "locality:A", None),
        "P3": ("commune:C", "locality:B", "lieu_dit:L2"),
    }
    assert (result.parcels, result.with_commune, result.with_locality, result.with_lieu_dit) == (
        3,
        3,
        3,
        2,
    )


def test_attachment_follows_a_parcel_that_moved(conn: psycopg.Connection[Any]) -> None:
    load_into(conn, [parcel("P3", 2561100)])
    load_zones_into(conn, LOCALITIES, [commune()], [L1, L2])
    attach_parcels_into(conn)

    load_into(conn, [parcel("P3", 2560200)])  # new geometry, now in locality A near L1
    attach_parcels_into(conn)

    assert attachments(conn) == {"P3": ("commune:C", "locality:A", "lieu_dit:L1")}


def test_a_zone_gone_from_the_source_is_removed_and_detached(
    conn: psycopg.Connection[Any],
) -> None:
    load_into(conn, [parcel("P1", 2560100)])
    load_zones_into(conn, LOCALITIES, [commune()], [L1, L2])
    attach_parcels_into(conn)

    result = load_zones_into(conn, LOCALITIES, [commune()], [L2])

    assert result.deleted == 1
    assert attachments(conn) == {"P1": ("commune:C", "locality:A", None)}


def test_reloading_zones_is_idempotent(conn: psycopg.Connection[Any]) -> None:
    load_zones_into(conn, LOCALITIES, [commune()], [L1, L2])
    result = load_zones_into(conn, LOCALITIES, [commune()], [L1, L2])

    assert result.deleted == 0
    count = conn.execute("SELECT count(*) FROM zone").fetchone()
    assert count == (5,)

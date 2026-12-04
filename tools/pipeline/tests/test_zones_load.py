import json
import sqlite3
import struct
from pathlib import Path

import pytest

from pipeline.zones_load import (
    Commune,
    LieuDit,
    Locality,
    gpkg_wkb,
    parse_lieux_dits,
    parse_localities,
    read_communes,
)


def wkb_square(x: float, y: float, size: float) -> bytes:
    """2D WKB polygon, little endian (type 3, one ring of five points)."""
    ring = [(x, y), (x + size, y), (x + size, y + size), (x, y + size), (x, y)]
    head = struct.pack("<BIII", 1, 3, 1, len(ring))
    return head + b"".join(struct.pack("<dd", px, py) for px, py in ring)


def gpkg_blob(wkb: bytes, envelope: int) -> bytes:
    flags = 0b1 | (envelope << 1)  # little endian + envelope kind
    sizes = {0: 0, 1: 32, 2: 48, 4: 64}
    return b"GP" + bytes([0, flags]) + struct.pack("<i", 2056) + b"\0" * sizes[envelope] + wkb


@pytest.mark.parametrize("envelope", [0, 1, 2, 4])
def test_gpkg_wkb_strips_header_and_envelope(envelope: int) -> None:
    wkb = wkb_square(0, 0, 10)
    assert gpkg_wkb(gpkg_blob(wkb, envelope)) == wkb


def test_gpkg_wkb_rejects_other_blobs() -> None:
    with pytest.raises(ValueError, match="not a GeoPackage geometry"):
        gpkg_wkb(b"\x01\x03\x00\x00\x00")


def test_parse_localities_ids_by_postcode_and_extra_digit() -> None:
    geometry = {"type": "MultiPolygon", "coordinates": []}
    collection = {
        "features": [
            {
                "properties": {"plz": 2012, "zusziff": "00", "langtext": "Auvernier"},
                "geometry": geometry,
            }
        ]
    }
    assert parse_localities(collection) == [
        Locality("locality:2012-00", "Auvernier", json.dumps(geometry))
    ]


def test_parse_lieux_dits_keeps_field_names_inside_the_box() -> None:
    text = """UUID;NAME;OBJEKTART;E;N
{AAA};Les Ruillères;Flurname swisstopo;2556000;1203000
{BBB};Clos du Village;Lokalname swisstopo;2556100;1203100
{CCC};Auvernier;Ort;2556200;1203200
{DDD};Far away;Flurname swisstopo;2600000;1203000
"""
    assert parse_lieux_dits(text, (2550000, 1200000, 2560000, 1210000)) == [
        LieuDit("lieu_dit:AAA", "Les Ruillères", 2556000, 1203000),
        LieuDit("lieu_dit:BBB", "Clos du Village", 2556100, 1203100),
    ]


def test_read_communes_keeps_ne_communes_without_lakes(tmp_path: Path) -> None:
    gpkg = tmp_path / "boundaries.gpkg"
    wkb = wkb_square(2550000, 1200000, 1000)
    with sqlite3.connect(gpkg) as db:
        db.execute(
            "CREATE TABLE tlm_hoheitsgebiet"
            " (bfs_nummer INTEGER, name TEXT, objektart TEXT, kantonsnummer INTEGER, geom BLOB)"
        )
        db.executemany(
            "INSERT INTO tlm_hoheitsgebiet VALUES (?, ?, ?, ?, ?)",
            [
                (6416, "Milvignes", "Gemeindegebiet", 24, gpkg_blob(wkb, 2)),
                (9174, "Lac de Neuchâtel (NE)", "Kantonsgebiet", 24, gpkg_blob(wkb, 2)),
                (5586, "Lausanne", "Gemeindegebiet", 22, gpkg_blob(wkb, 2)),
            ],
        )
    assert read_communes(gpkg) == [Commune("commune:6416", "Milvignes", wkb)]

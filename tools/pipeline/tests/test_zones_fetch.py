import json
import urllib.parse
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest

from pipeline import zones
from pipeline.context import Context
from pipeline.parcels import CACHE_FILE as PARCELS_FILE


def square(x: float, y: float) -> dict[str, Any]:
    ring = [[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10], [x, y]]
    return {
        "type": "Feature",
        "properties": {},
        "geometry": {"type": "Polygon", "coordinates": [ring]},
    }


class FakeSwisstopo:
    """STAC catalogue with two editions per collection, a paged identify API, and file downloads."""

    def __init__(self, localities: int = 120, fail_at_offset: int | None = None) -> None:
        self.localities = localities
        self.fail_at_offset = fail_at_offset
        self.requests: list[str] = []

    def __call__(self, url: str, headers: Mapping[str, str]) -> bytes:
        self.requests.append(url)
        if "/items?" in url:
            collection = url.split("/collections/")[1].split("/")[0]
            suffix = zones.COMMUNES[1] if collection == zones.COMMUNES[0] else zones.NAMES[1]
            # Newest first on purpose: the edition must be chosen by date, not by position.
            items = [
                {
                    "properties": {"datetime": f"{year}-01-01T00:00:00Z"},
                    "assets": {
                        f"{collection}_{year}{suffix}": {"href": f"https://files/{year}{suffix}"}
                    },
                }
                for year in (2026, 2025)
            ]
            return json.dumps({"features": items}).encode()
        if url.startswith(zones.IDENTIFY_URL):
            offset = int(urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["offset"][0])
            if offset == self.fail_at_offset:
                raise OSError("network down")
            count = max(0, min(zones.PAGE_SIZE, self.localities - offset))
            return json.dumps({"results": [{"id": offset + i} for i in range(count)]}).encode()
        return f"file {url.rsplit('/', 1)[-1]}".encode()


def make_ctx(tmp_path: Path, server: FakeSwisstopo, refresh: bool = False) -> Context:
    collection = {"type": "FeatureCollection", "features": [square(2560000, 1200000)]}
    (tmp_path / PARCELS_FILE).write_text(json.dumps(collection), "utf-8")
    return Context(cache_dir=tmp_path, http_get=server, refresh=refresh)


def test_vineyard_bbox_is_widened_by_the_margin() -> None:
    features = [square(2560000, 1200000), square(2561000, 1201000)]
    assert zones.vineyard_bbox(features, margin=1000) == (2559000, 1199000, 2562010, 1202010)


def test_pages_through_every_locality(tmp_path: Path) -> None:
    server = FakeSwisstopo(localities=120)
    zones.fetch_zones(make_ctx(tmp_path, server))
    localities = json.loads((tmp_path / zones.LOCALITIES_FILE).read_text("utf-8"))["features"]
    assert [f["id"] for f in localities] == list(range(120))
    offsets = [u for u in server.requests if u.startswith(zones.IDENTIFY_URL)]
    assert len(offsets) == 3  # 50 + 50 + 20


def test_downloads_the_newest_edition_of_communes_and_names(tmp_path: Path) -> None:
    zones.fetch_zones(make_ctx(tmp_path, FakeSwisstopo()))
    communes = (tmp_path / zones.COMMUNES_FILE).read_text()
    names = (tmp_path / zones.NAMES_FILE).read_text()
    assert communes == f"file 2026{zones.COMMUNES[1]}"
    assert names == f"file 2026{zones.NAMES[1]}"


def test_reuses_the_cache_without_network(tmp_path: Path) -> None:
    zones.fetch_zones(make_ctx(tmp_path, FakeSwisstopo()))
    server = FakeSwisstopo()
    zones.fetch_zones(make_ctx(tmp_path, server))
    assert server.requests == []


def test_refresh_downloads_again(tmp_path: Path) -> None:
    zones.fetch_zones(make_ctx(tmp_path, FakeSwisstopo()))
    server = FakeSwisstopo()
    zones.fetch_zones(make_ctx(tmp_path, server, refresh=True))
    assert len(server.requests) == 3 + 2 * 2  # identify pages + (catalogue + file) per collection


def test_needs_the_parcels_first(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="run fetch_parcels first"):
        zones.fetch_zones(Context(cache_dir=tmp_path, http_get=FakeSwisstopo()))


def test_stops_on_the_empty_page_after_an_exact_multiple(tmp_path: Path) -> None:
    server = FakeSwisstopo(localities=2 * zones.PAGE_SIZE)
    zones.fetch_zones(make_ctx(tmp_path, server))
    localities = json.loads((tmp_path / zones.LOCALITIES_FILE).read_text("utf-8"))["features"]
    assert len(localities) == 100
    offsets = [u for u in server.requests if u.startswith(zones.IDENTIFY_URL)]
    assert len(offsets) == 3  # 50 + 50 + an empty page


def test_a_page_failing_midway_leaves_no_file(tmp_path: Path) -> None:
    server = FakeSwisstopo(localities=120, fail_at_offset=zones.PAGE_SIZE)
    with pytest.raises(OSError, match="network down"):
        zones.fetch_zones(make_ctx(tmp_path, server))
    assert not (tmp_path / zones.LOCALITIES_FILE).exists()
    assert list(tmp_path.glob("*.partial")) == []


def test_a_page_failing_midway_keeps_the_previous_file(tmp_path: Path) -> None:
    zones.fetch_zones(make_ctx(tmp_path, FakeSwisstopo(localities=120)))
    server = FakeSwisstopo(localities=80, fail_at_offset=zones.PAGE_SIZE)
    with pytest.raises(OSError, match="network down"):
        zones.fetch_zones(make_ctx(tmp_path, server, refresh=True))
    localities = json.loads((tmp_path / zones.LOCALITIES_FILE).read_text("utf-8"))["features"]
    assert len(localities) == 120

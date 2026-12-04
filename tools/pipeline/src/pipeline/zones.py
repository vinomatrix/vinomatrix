"""Zones a wine label can name (ADR 0004 and its amendment), swisstopo open data. See docs/DATA.md.

- localities (official locality directory, e.g. Auvernier): geo.admin.ch identify API → GeoJSON;
  the directory has no GeoPackage, and the API returns only what lies around the vineyards;
- political communes (swissBOUNDARIES3D, e.g. Milvignes): GeoPackage;
- lieux-dits (swissNAMES3D): CSV, they are points and the CSV carries their coordinates.
"""

import json
import logging
import urllib.parse
from pathlib import Path
from typing import Any

from pipeline.context import Context
from pipeline.parcels import CACHE_FILE as PARCELS_FILE

log = logging.getLogger(__name__)

STAC_URL = "https://data.geo.admin.ch/api/stac/v1/collections"
IDENTIFY_URL = "https://api3.geo.admin.ch/rest/services/api/MapServer/identify"
LOCALITY_LAYER = "ch.swisstopo-vd.ortschaftenverzeichnis_plz"
COMMUNES = ("ch.swisstopo.swissboundaries3d", "_2056_5728.gpkg.zip")
NAMES = ("ch.swisstopo.swissnames3d", "_2056.csv.zip")
PAGE_SIZE = 50
# Around the vineyard parcels, so a parcel on the edge still finds its locality.
MARGIN_M = 1000

LOCALITIES_FILE = "localities_ne.geojson"
COMMUNES_FILE = "swissboundaries3d.gpkg.zip"
NAMES_FILE = "swissnames3d.csv.zip"

Bbox = tuple[float, float, float, float]


def vineyard_bbox(features: list[dict[str, Any]], margin: float = MARGIN_M) -> Bbox:
    """Bounding box of the parcels' vertices (EPSG:2056), widened by `margin` metres."""
    xs: list[float] = []
    ys: list[float] = []
    for feature in features:
        for ring in feature["geometry"]["coordinates"]:
            for x, y in ring:
                xs.append(x)
                ys.append(y)
    if not xs:
        raise ValueError("no parcel coordinates to bound")
    return (min(xs) - margin, min(ys) - margin, max(xs) + margin, max(ys) + margin)


def identify_url(bbox: Bbox, offset: int) -> str:
    query = {
        "layers": f"all:{LOCALITY_LAYER}",
        "geometry": ",".join(f"{v:.0f}" for v in bbox),
        "geometryType": "esriGeometryEnvelope",
        "sr": "2056",
        "returnGeometry": "true",
        "geometryFormat": "geojson",
        "tolerance": "0",
        "limit": str(PAGE_SIZE),
        "offset": str(offset),
        "lang": "fr",
    }
    return f"{IDENTIFY_URL}?{urllib.parse.urlencode(query)}"


def latest_asset_url(ctx: Context, collection: str, suffix: str) -> str:
    """URL of `suffix` in the newest edition (one STAC item per edition, dated by `datetime`).

    Asked each time rather than pinned, so next year's edition comes without a code change.
    Chosen by date, not by position: the catalogue order is not a documented contract.
    """
    items = json.loads(ctx.http_get(f"{STAC_URL}/{collection}/items?limit=100", {}))["features"]
    # ISO 8601 timestamps in UTC compare correctly as text.
    for item in sorted(items, key=lambda item: item["properties"]["datetime"], reverse=True):
        for key, asset in item["assets"].items():
            if key.endswith(suffix):
                return str(asset["href"])
    raise RuntimeError(f"no asset ending in {suffix} in {collection}")


def write_atomic(target: Path, data: bytes) -> None:
    # Written aside first so a failed download never leaves a truncated file in the cache.
    partial = target.with_suffix(".partial")
    partial.write_bytes(data)
    partial.replace(target)


def fetch_localities(ctx: Context, bbox: Bbox) -> list[dict[str, Any]]:
    features: list[dict[str, Any]] = []
    while True:
        page = json.loads(ctx.http_get(identify_url(bbox, len(features)), {}))["results"]
        features.extend(page)
        if len(page) < PAGE_SIZE:
            return features


def fetch_zones(ctx: Context) -> list[Path]:
    """Download localities, communes and lieux-dits into the cache; again only with --refresh."""
    parcels = ctx.cache_dir / PARCELS_FILE
    if not parcels.exists():
        raise FileNotFoundError(f"{parcels} is missing; run fetch_parcels first")
    ctx.cache_dir.mkdir(parents=True, exist_ok=True)

    localities = ctx.cache_dir / LOCALITIES_FILE
    if localities.exists() and not ctx.refresh:
        log.info("cached: %s (use --refresh to download again)", localities)
    else:
        bbox = vineyard_bbox(json.loads(parcels.read_text("utf-8"))["features"])
        features = fetch_localities(ctx, bbox)
        collection = {"type": "FeatureCollection", "features": features}
        write_atomic(localities, json.dumps(collection).encode())
        log.info("downloaded %d localities to %s", len(features), localities)

    targets = [localities]
    for (collection_id, suffix), name in ((COMMUNES, COMMUNES_FILE), (NAMES, NAMES_FILE)):
        target = ctx.cache_dir / name
        targets.append(target)
        if target.exists() and not ctx.refresh:
            log.info("cached: %s (use --refresh to download again)", target)
            continue
        url = latest_asset_url(ctx, collection_id, suffix)
        write_atomic(target, ctx.http_get(url, {}))
        log.info("downloaded %s to %s", url.rsplit("/", 1)[-1], target)
    return targets

from collections.abc import Mapping
from datetime import date
from pathlib import Path

import pytest

from pipeline import meteoswiss
from pipeline.context import Context

TODAY = date(2026, 12, 3)


class FakeServer:
    """Serves a one-day CSV per file and records the requests.

    "historical" ends on `historical_ends`, "recent" holds TODAY.
    """

    def __init__(self, historical_ends: date = date(2025, 12, 31)) -> None:
        self.historical_ends = historical_ends
        self.requests: list[str] = []

    def __call__(self, url: str, headers: Mapping[str, str]) -> bytes:
        self.requests.append(url)
        day = self.historical_ends if "historical" in url else TODAY
        return f"station_abbr;reference_timestamp;tre200d0\nNEU;{day:%d.%m.%Y} 00:00;1.0\n".encode()


def fetch(
    tmp_path: Path, server: FakeServer, today: date = TODAY, refresh: bool = False
) -> list[Path]:
    ctx = Context(cache_dir=tmp_path, http_get=server, refresh=refresh, today=lambda: today)
    return meteoswiss.fetch_meteoswiss(ctx)


def downloaded(server: FakeServer) -> list[str]:
    return [url.rsplit("/", 1)[-1] for url in server.requests]


def test_downloads_both_files_into_the_cache(tmp_path: Path) -> None:
    server = FakeServer()
    historical, recent = fetch(tmp_path, server)
    assert server.requests == [
        "https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/neu/ogd-smn_neu_d_historical.csv",
        "https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/neu/ogd-smn_neu_d_recent.csv",
    ]
    assert "31.12.2025" in historical.read_text()
    assert "03.12.2026" in recent.read_text()


def test_downloads_only_recent_when_historical_is_up_to_date(tmp_path: Path) -> None:
    fetch(tmp_path, FakeServer())
    server = FakeServer()
    fetch(tmp_path, server)
    assert downloaded(server) == ["ogd-smn_neu_d_recent.csv"]


def test_downloads_historical_again_after_the_year_change(tmp_path: Path) -> None:
    fetch(tmp_path, FakeServer(historical_ends=date(2025, 12, 31)))
    server = FakeServer(historical_ends=date(2026, 12, 31))
    fetch(tmp_path, server, today=date(2027, 1, 5))
    assert downloaded(server) == ["ogd-smn_neu_d_historical.csv", "ogd-smn_neu_d_recent.csv"]


def test_keeps_downloading_historical_until_meteoswiss_switches(tmp_path: Path) -> None:
    # MeteoSwiss has not moved 2026 into "historical" yet: the new file still ends in 2025.
    fetch(tmp_path, FakeServer(historical_ends=date(2025, 12, 31)), today=date(2027, 1, 2))
    server = FakeServer(historical_ends=date(2025, 12, 31))
    fetch(tmp_path, server, today=date(2027, 1, 3))
    assert downloaded(server) == ["ogd-smn_neu_d_historical.csv", "ogd-smn_neu_d_recent.csv"]


def test_refresh_downloads_historical_again(tmp_path: Path) -> None:
    fetch(tmp_path, FakeServer())
    server = FakeServer()
    fetch(tmp_path, server, refresh=True)
    assert len(server.requests) == 2


def test_failed_download_keeps_the_previous_file(tmp_path: Path) -> None:
    fetch(tmp_path, FakeServer())

    def offline(url: str, headers: Mapping[str, str]) -> bytes:
        raise OSError("network down")

    with pytest.raises(OSError):
        meteoswiss.fetch_meteoswiss(
            Context(cache_dir=tmp_path, http_get=offline, today=lambda: TODAY)
        )
    recent = tmp_path / meteoswiss.cache_file("recent")
    assert "03.12.2026" in recent.read_text()

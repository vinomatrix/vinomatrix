from collections.abc import Mapping
from pathlib import Path

import pytest

from pipeline import meteoswiss
from pipeline.context import Context


class FakeServer:
    """Answers every URL with a one-line CSV naming the file, and records the requests."""

    def __init__(self) -> None:
        self.requests: list[str] = []

    def __call__(self, url: str, headers: Mapping[str, str]) -> bytes:
        self.requests.append(url)
        return f"from {url.rsplit('/', 1)[-1]}\n".encode()


def fetch(tmp_path: Path, server: FakeServer, refresh: bool = False) -> list[Path]:
    return meteoswiss.fetch_meteoswiss(
        Context(cache_dir=tmp_path, http_get=server, refresh=refresh)
    )


def test_downloads_both_files_into_the_cache(tmp_path: Path) -> None:
    server = FakeServer()
    historical, recent = fetch(tmp_path, server)
    assert server.requests == [
        "https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/neu/ogd-smn_neu_d_historical.csv",
        "https://data.geo.admin.ch/ch.meteoschweiz.ogd-smn/neu/ogd-smn_neu_d_recent.csv",
    ]
    assert historical.read_text() == "from ogd-smn_neu_d_historical.csv\n"
    assert recent.read_text() == "from ogd-smn_neu_d_recent.csv\n"


def test_downloads_only_recent_when_historical_is_cached(tmp_path: Path) -> None:
    fetch(tmp_path, FakeServer())
    server = FakeServer()
    fetch(tmp_path, server)
    assert [url.rsplit("/", 1)[-1] for url in server.requests] == ["ogd-smn_neu_d_recent.csv"]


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
        meteoswiss.fetch_meteoswiss(Context(cache_dir=tmp_path, http_get=offline))
    recent = tmp_path / meteoswiss.cache_file("recent")
    assert recent.read_text() == "from ogd-smn_neu_d_recent.csv\n"

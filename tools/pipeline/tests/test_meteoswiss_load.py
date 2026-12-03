"""Integration tests against a migrated PostGIS. Each test rolls back, so local data is untouched.

Run with `DATABASE_URL` set after `pnpm db:up && pnpm db:migrate`; skipped otherwise (CI for now).
"""

import os
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any

import psycopg
import pytest

from pipeline.context import Context
from pipeline.meteoswiss import DailyRow, load_daily_temperature, load_temperatures_into

DATABASE_URL = os.environ.get("DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE_URL, reason="needs DATABASE_URL and a migrated DB")


@pytest.fixture
def conn() -> Iterator[psycopg.Connection[Any]]:
    assert DATABASE_URL
    with psycopg.connect(DATABASE_URL) as connection:
        connection.execute("DELETE FROM daily_temperature")
        yield connection
        connection.rollback()


def stored(conn: psycopg.Connection[Any]) -> list[tuple[Any, ...]]:
    return conn.execute(
        "SELECT station, day, tmean FROM daily_temperature ORDER BY station, day"
    ).fetchall()


def test_loads_rows_and_reports_gaps(conn: psycopg.Connection[Any]) -> None:
    rows = [DailyRow("NEU", date(2026, 11, 26), 4.5), DailyRow("NEU", date(2026, 12, 1), 1.0)]

    result = load_temperatures_into(conn, rows)

    assert (result.changed, result.total) == (2, 2)
    assert result.gaps == [(date(2026, 11, 26), date(2026, 12, 1))]
    assert stored(conn) == [("NEU", date(2026, 11, 26), 4.5), ("NEU", date(2026, 12, 1), 1.0)]


def test_reloading_is_idempotent(conn: psycopg.Connection[Any]) -> None:
    rows = [DailyRow("NEU", date(2026, 3, 1), -2.5), DailyRow("NEU", date(2026, 3, 2), 0.5)]
    load_temperatures_into(conn, rows)

    result = load_temperatures_into(conn, rows)

    assert (result.changed, result.total) == (0, 2)


def test_late_days_are_added_and_corrections_applied(conn: psycopg.Connection[Any]) -> None:
    load_temperatures_into(conn, [DailyRow("NEU", date(2026, 3, 1), -2.5)])

    result = load_temperatures_into(
        conn, [DailyRow("NEU", date(2026, 3, 1), -2.0), DailyRow("NEU", date(2026, 3, 2), 0.5)]
    )

    assert (result.changed, result.total) == (2, 2)
    assert stored(conn) == [("NEU", date(2026, 3, 1), -2.0), ("NEU", date(2026, 3, 2), 0.5)]


def test_missing_cache_is_reported(tmp_path: Path) -> None:
    assert DATABASE_URL
    ctx = Context(cache_dir=tmp_path, env={"DATABASE_URL": DATABASE_URL})
    with pytest.raises(FileNotFoundError, match="run fetch_meteoswiss first"):
        load_daily_temperature(ctx)

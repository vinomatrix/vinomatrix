from datetime import date

import pytest

from pipeline.meteoswiss import (
    DailyRow,
    check_complete,
    find_gaps,
    is_stale,
    merge,
    parse_daily,
)

# Header and rows shortened from ogd-smn_neu_d_recent.csv: real files have about 40 columns.
CSV = """station_abbr;reference_timestamp;tre200d0;tre200dx;tre200dn;rre150d0
NEU;28.02.2026 00:00;4.1;9.8;-0.5;0
NEU;01.03.2026 00:00;-2.5;1.2;-6.0;3.3
"""


def test_parses_swiss_dates_and_daily_mean() -> None:
    assert parse_daily(CSV) == [
        DailyRow("NEU", date(2026, 2, 28), 4.1),
        DailyRow("NEU", date(2026, 3, 1), -2.5),
    ]


def test_reads_the_mean_by_column_name_not_position() -> None:
    reordered = """station_abbr;reference_timestamp;rre150d0;tre200d0
NEU;01.03.2026 00:00;3.3;-2.5
"""
    assert parse_daily(reordered) == [DailyRow("NEU", date(2026, 3, 1), -2.5)]


def test_leaves_out_days_without_a_mean() -> None:
    missing = """station_abbr;reference_timestamp;tre200d0
NEU;01.03.2026 00:00;
NEU;02.03.2026 00:00;0.4
"""
    assert parse_daily(missing) == [DailyRow("NEU", date(2026, 3, 2), 0.4)]


def test_header_only_gives_no_rows() -> None:
    assert parse_daily("station_abbr;reference_timestamp;tre200d0\n") == []


def days(*isodates: str) -> list[DailyRow]:
    return [DailyRow("NEU", date.fromisoformat(d), 10.0) for d in isodates]


def test_consecutive_days_have_no_gap_across_a_year_end() -> None:
    assert find_gaps(days("2025-12-30", "2025-12-31", "2026-01-01")) == []


def test_reports_missing_days_as_the_dates_around_them() -> None:
    # The real NEU recent file, 2026-12-01: 27 to 30 November were missing.
    assert find_gaps(days("2026-11-25", "2026-11-26", "2026-12-01")) == [
        (date(2026, 11, 26), date(2026, 12, 1))
    ]


def test_reports_every_gap() -> None:
    assert find_gaps(days("2026-03-01", "2026-03-03", "2026-03-04", "2026-03-07")) == [
        (date(2026, 3, 1), date(2026, 3, 3)),
        (date(2026, 3, 4), date(2026, 3, 7)),
    ]


def test_reports_wrong_order_and_duplicates() -> None:
    assert find_gaps(days("2026-03-02", "2026-03-01", "2026-03-01")) == [
        (date(2026, 3, 2), date(2026, 3, 1)),
        (date(2026, 3, 1), date(2026, 3, 1)),
    ]


def test_empty_or_single_day_has_no_gap() -> None:
    assert find_gaps([]) == []
    assert find_gaps(days("2026-03-01")) == []


def test_merge_sorts_and_lets_the_later_file_win_on_overlap() -> None:
    historical = [
        DailyRow("NEU", date(2025, 12, 30), 1.0),
        DailyRow("NEU", date(2025, 12, 31), 2.0),
    ]
    recent = [DailyRow("NEU", date(2026, 1, 1), 3.0), DailyRow("NEU", date(2025, 12, 31), 2.5)]
    assert merge(historical, recent) == [
        DailyRow("NEU", date(2025, 12, 30), 1.0),
        DailyRow("NEU", date(2025, 12, 31), 2.5),
        DailyRow("NEU", date(2026, 1, 1), 3.0),
    ]


@pytest.mark.parametrize(
    ("last_day", "today", "stale"),
    [
        (date(2025, 12, 31), date(2026, 12, 3), False),  # same year: up to date
        (date(2025, 12, 31), date(2027, 1, 5), True),  # year change: 2026 is missing
        (date(2026, 12, 31), date(2027, 1, 5), False),  # MeteoSwiss has switched
        (date(2025, 6, 30), date(2026, 3, 1), True),  # truncated file
        (None, date(2026, 3, 1), True),  # empty file
    ],
)
def test_is_stale(last_day: date | None, today: date, stale: bool) -> None:
    assert is_stale(last_day, today) is stale


def test_a_recent_gap_is_returned_as_late_publication() -> None:
    # 1 December, two days ago: MeteoSwiss may still publish 27 to 30 November.
    rows = days("2026-11-26", "2026-12-01", "2026-12-02")
    assert check_complete(rows, date(2026, 12, 3)) == [(date(2026, 11, 26), date(2026, 12, 1))]


def test_an_old_gap_raises() -> None:
    rows = days("2026-10-01", "2026-10-05", "2026-12-02")
    with pytest.raises(RuntimeError, match="missing from 2026-10-02 to 2026-10-04"):
        check_complete(rows, date(2026, 12, 3))


def test_a_year_long_gap_ending_today_raises() -> None:
    # Stale "historical" (ends 2025) next to a fresh "recent" (2026): the gap ends yesterday.
    rows = days("2025-12-31", "2026-12-02")
    with pytest.raises(RuntimeError, match="missing from 2026-01-01 to 2026-12-01"):
        check_complete(rows, date(2026, 12, 3))


def test_a_series_that_stopped_raises() -> None:
    # No gap at all, but nothing new for weeks: "recent" is no longer updated.
    with pytest.raises(RuntimeError, match="stop on 2025-12-31"):
        check_complete(days("2025-12-30", "2025-12-31"), date(2027, 1, 20))


def test_no_rows_raises() -> None:
    with pytest.raises(RuntimeError, match="no NEU daily temperature"):
        check_complete([], date(2026, 12, 3))

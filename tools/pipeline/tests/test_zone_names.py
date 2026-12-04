"""`normalize_place_name` (migration 0004_create_zone) against a migrated PostGIS.

Run with `DATABASE_URL` set after `pnpm db:up && pnpm db:migrate`; skipped otherwise (CI for now).
"""

import os

import psycopg
import pytest

DATABASE_URL = os.environ.get("DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE_URL, reason="needs DATABASE_URL and a migrated DB")


def normalize(name: str) -> str:
    assert DATABASE_URL
    with psycopg.connect(DATABASE_URL) as conn:
        row = conn.execute("SELECT normalize_place_name(%s)", (name,)).fetchone()
    assert row
    return row[0]


@pytest.mark.parametrize(
    ("label", "key"),
    [
        ("Saint-Blaise", "saint blaise"),
        ("St-Blaise", "saint blaise"),  # postal abbreviation (locality directory)
        ("St Blaise", "saint blaise"),
        ("St. Blaise", "saint blaise"),
        ("ST-BLAISE", "saint blaise"),
        ("Clos Ste-Hélène", "clos sainte helene"),
        ("Clos Ste. Hélène", "clos sainte helene"),
        ("Cressier NE", "cressier"),  # canton suffix (locality directory)
        ("Cressier (NE)", "cressier"),  # canton suffix (political commune)
        ("Cormondrèche", "cormondreche"),
        ("Champ-du-Moulin", "champ du moulin"),
        ("L'Escarbillon", "l escarbillon"),
        ("L\u2019Escarbillon", "l escarbillon"),  # typographic apostrophe
        ("  Les   Ruillères ", "les ruilleres"),
    ],
)
def test_label_spellings_share_one_key(label: str, key: str) -> None:
    assert normalize(label) == key


@pytest.mark.parametrize("word", ["Stade", "Les Stations", "Neuchâtel", "Le Landeron"])
def test_words_that_only_look_like_abbreviations_are_kept(word: str) -> None:
    assert "saint" not in normalize(word)

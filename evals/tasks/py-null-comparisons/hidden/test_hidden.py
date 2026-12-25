import pytest

from minisql import Database

SETUP = """
CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT, team INTEGER, age INTEGER, city TEXT);
CREATE TABLE fans (name TEXT, city TEXT);
INSERT INTO players VALUES (1, 'Ada', 1, 31, 'Graz'), (2, 'Bo', 2, 24, NULL), (3, 'Cleo', NULL, NULL, 'Linz'), (4, 'Dan', 2, NULL, NULL);
INSERT INTO fans VALUES ('Eve', 'Graz'), ('Fay', NULL), ('Gus', 'Linz');
"""


@pytest.fixture(params=["plain", "optimized", "index"])
def database(request):
    database = Database(request.param != "plain")
    database.script(SETUP)
    if request.param == "index":
        database.script("CREATE INDEX by_age ON players (age); CREATE INDEX by_team ON players (team); CREATE INDEX by_city ON players (city)")
    return database


def names(database, condition):
    return "".join(sorted(name[0] for [name] in database.query(f"SELECT name FROM players WHERE {condition}")))


@pytest.mark.parametrize("condition, expected", [
    ("NOT team = 1", "BD"), ("team <> 1", "BD"), ("NOT team <> 1", "A"), ("NOT (team = 2 AND age = 24)", "A"), ("NOT (team = 1 OR age = 24)", ""),
    ("team = NULL", ""), ("NOT team = NULL", ""), ("(team = 1) IS NULL", "C"),
])
def test_nobody_knows_if_null_is_equal(database, condition, expected):
    assert names(database, condition) == expected


@pytest.mark.parametrize("condition, expected", [
    ("team IN (1, NULL)", "A"), ("team NOT IN (1, NULL)", ""), ("team NOT IN (1)", "BD"), ("NOT team IN (1)", "BD"),
])
def test_lists(database, condition, expected):
    assert names(database, condition) == expected


@pytest.mark.parametrize("condition, expected", [
    ("age BETWEEN 20 AND 30", "B"), ("age NOT BETWEEN 20 AND 30", "A"), ("30 BETWEEN age AND 99", "B"), ("NOT 30 BETWEEN 99 AND age", "ABCD"),
])
def test_between(database, condition, expected):
    assert names(database, condition) == expected


@pytest.mark.parametrize("condition, expected", [
    ("age < 30", "B"), ("age <= 24", "B"), ("age < 99", "AB"), ("99 > age", "AB"), ("age > 30", "A"), ("NOT age < 30", "A"), ("city < 'H'", "A"), ("age IS NULL", "CD"),
])
def test_limits(database, condition, expected):
    assert names(database, condition) == expected


def test_functions_leave_out_null(database):
    [row] = database.query("SELECT COUNT(age), COUNT(*), AVG(age), MIN(age), MAX(age), SUM(age), COUNT(DISTINCT age) FROM players")
    assert row == (2, 4, 27.5, 24, 31, 55, 2)
    assert database.query("SELECT COUNT(age), AVG(age), MIN(age), SUM(age) FROM players WHERE id > 2") == [(0, None, None, None)]


def test_functions_in_groups(database):
    assert database.query("SELECT team, COUNT(age), AVG(age) FROM players GROUP BY team ORDER BY team") == [(None, 0, None), (1, 1, 31.0), (2, 1, 24.0)]


def test_joins(database):
    assert sorted(database.query("SELECT p.name, f.name FROM players p JOIN fans f ON p.city = f.city")) == [("Ada", "Eve"), ("Cleo", "Gus")]
    assert sorted(database.query("SELECT p.name, f.name FROM players p JOIN fans f ON f.city = p.city AND p.id > 1")) == [("Cleo", "Gus")]


def test_the_value_of_a_comparison(database):
    assert database.query("SELECT NULL = NULL, 1 <> NULL, NULL < 1, NOT NULL = 1, 2 IN (1, NULL), 1 IN (1, NULL)") == [(None, None, None, None, None, True)]
    assert database.query("SELECT 1 = 2 AND NULL = 1, 1 = 1 OR NULL = 1, 1 = 1 AND NULL = 1") == [(False, True, None)]


def test_all_nulls_belong_together_in_groups_and_come_first(database):
    assert database.query("SELECT DISTINCT city FROM players ORDER BY city") == [(None,), ("Graz",), ("Linz",)]
    assert database.query("SELECT city, COUNT(*) FROM players GROUP BY city ORDER BY city") == [(None, 2), ("Graz", 1), ("Linz", 1)]

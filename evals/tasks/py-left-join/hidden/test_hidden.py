import pytest

from minisql import Database, SqlError

SETUP = """
CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT, city TEXT);
CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT, team INTEGER, age INTEGER);
CREATE TABLE goals (player INTEGER, minute INTEGER);
CREATE INDEX players_age ON players (age);
INSERT INTO teams VALUES (1, 'Red', 'Graz'), (2, 'Blue', 'Linz'), (3, 'Green', NULL);
INSERT INTO players VALUES (1, 'Ada', 1, 31), (2, 'Bo', 1, 24), (3, 'Cleo', 2, 24), (4, 'Dan', NULL, 19);
INSERT INTO goals VALUES (1, 10), (1, 55), (NULL, 90);
"""


@pytest.fixture(params=[True, False], ids=["optimized", "plain"])
def rows(request):
    database = Database(request.param)
    database.script(SETUP)
    return lambda sql: sorted(database.query(sql), key=repr)


def test_teams_without_players_are_there(rows):
    expected = [("Blue", "Cleo"), ("Green", None), ("Red", "Ada"), ("Red", "Bo")]
    assert rows("SELECT t.name, p.name FROM teams t LEFT JOIN players p ON p.team = t.id") == expected
    assert rows("SELECT t.name, p.name FROM teams t left outer join players p ON t.id = p.team") == expected


def test_all_columns_of_the_right_side_are_null(rows):
    assert rows("SELECT p.*, t.* FROM players p LEFT JOIN teams t ON t.id = p.team WHERE p.id = 4") == [(4, "Dan", None, 19, None, None, None)]


def test_null_fits_nothing(rows):
    assert rows("SELECT p.name, g.minute FROM players p LEFT JOIN goals g ON g.player = p.id") == [
        ("Ada", 10), ("Ada", 55), ("Bo", None), ("Cleo", None), ("Dan", None),
    ]
    assert rows("SELECT g.minute, p.name FROM goals g LEFT JOIN players p ON g.player = p.id WHERE g.minute = 90") == [(90, None)]


def test_a_condition_on_the_right_side_in_on(rows):
    assert rows("SELECT t.name, p.name FROM teams t LEFT JOIN players p ON p.team = t.id AND p.age > 30") == [("Blue", None), ("Green", None), ("Red", "Ada")]
    assert rows("SELECT t.name, p.name FROM teams t LEFT JOIN players p ON p.age = 19 AND p.team = t.id") == [("Blue", None), ("Green", None), ("Red", None)]


def test_a_condition_on_the_left_side_in_on_loses_nothing(rows):
    assert rows("SELECT t.name, p.name FROM teams t LEFT JOIN players p ON p.team = t.id AND t.city = 'Linz'") == [("Blue", "Cleo"), ("Green", None), ("Red", None)]
    assert rows("SELECT t.name, p.name FROM teams t LEFT JOIN players p ON t.id = 9") == [("Blue", None), ("Green", None), ("Red", None)]
    assert rows("SELECT t.name, p.name FROM teams t LEFT JOIN players p ON FALSE") == [("Blue", None), ("Green", None), ("Red", None)]


def test_where_comes_after_the_join(rows):
    assert rows("SELECT t.name FROM teams t LEFT JOIN players p ON p.team = t.id WHERE p.id IS NULL") == [("Green",)]
    assert rows("SELECT t.name, p.name FROM teams t LEFT JOIN players p ON p.team = t.id WHERE p.age = 24") == [("Blue", "Cleo"), ("Red", "Bo")]
    assert rows("SELECT t.name, p.name FROM teams t LEFT JOIN players p ON p.team = t.id WHERE t.id > 1") == [("Blue", "Cleo"), ("Green", None)]
    assert rows("SELECT t.name FROM teams t LEFT JOIN players p ON p.team = t.id WHERE COALESCE(p.age, 0) < 20") == [("Green",)]


def test_both_at_once(rows):
    assert rows("SELECT t.name, p.name FROM teams t LEFT JOIN players p ON p.team = t.id AND p.age > 30 WHERE p.id IS NULL AND t.city = 'Linz'") == [("Blue", None)]


def test_several_joins(rows):
    assert rows("SELECT t.name, p.name, g.minute FROM teams t LEFT JOIN players p ON p.team = t.id LEFT JOIN goals g ON g.player = p.id") == [
        ("Blue", "Cleo", None), ("Green", None, None), ("Red", "Ada", 10), ("Red", "Ada", 55), ("Red", "Bo", None),
    ]
    assert rows("SELECT t.name, p.name, g.minute FROM teams t LEFT JOIN players p ON p.team = t.id JOIN goals g ON g.player = p.id") == [("Red", "Ada", 10), ("Red", "Ada", 55)]
    assert rows("SELECT p.name, t.name, g.minute FROM players p JOIN teams t ON p.team = t.id LEFT JOIN goals g ON g.player = p.id AND g.minute < 50") == [
        ("Ada", "Red", 10), ("Bo", "Red", None), ("Cleo", "Blue", None),
    ]


def test_groups_count_nothing_as_zero(rows):
    assert rows("SELECT t.name, COUNT(p.id), COUNT(*) FROM teams t LEFT JOIN players p ON p.team = t.id GROUP BY t.name") == [("Blue", 1, 1), ("Green", 0, 1), ("Red", 2, 2)]


def test_an_empty_table_on_either_side():
    database = Database()
    database.script("CREATE TABLE a (x INTEGER); CREATE TABLE b (y INTEGER); INSERT INTO a VALUES (1), (2)")
    assert database.query("SELECT * FROM a LEFT JOIN b ON TRUE") == [(1, None), (2, None)]
    assert database.query("SELECT * FROM b LEFT JOIN a ON TRUE") == []


def test_explain_shows_it():
    database = Database()
    database.script(SETUP)
    lines = [line.strip() for [line] in database.query("EXPLAIN SELECT t.name FROM teams t LEFT JOIN players p ON p.team = t.id")]
    assert "Left join on p.team = t.id" in lines


def test_the_other_joins_and_quoted_names_stay(rows):
    assert rows("SELECT t.name, p.name FROM teams t JOIN players p ON p.team = t.id AND t.city = 'Linz'") == [("Blue", "Cleo")]
    assert rows("SELECT t.name, p.name FROM teams t INNER JOIN players p ON p.team = t.id WHERE p.age = 24") == [("Blue", "Cleo"), ("Red", "Bo")]
    assert rows('SELECT name AS "left" FROM teams WHERE id = 1') == [("Red",)]
    with pytest.raises(SqlError):
        rows("SELECT * FROM teams t OUTER JOIN players p ON TRUE")

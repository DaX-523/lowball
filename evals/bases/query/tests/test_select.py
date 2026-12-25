import pytest

from minisql import ast
from minisql.errors import SqlError
from tests.helpers import league, numbers

QUERIES = [
    "SELECT p.name, t.name FROM players p {join} teams t ON p.team = t.id",
    "SELECT t.name, p.name FROM teams t {join} players p ON p.team = t.id AND p.age > 20",
    "SELECT t.name, p.name FROM teams t {join} players p ON p.team = t.id WHERE p.age = 24",
    "SELECT t.name, p.name FROM teams t {join} players p ON p.team = t.id WHERE t.city = 'Graz' AND p.wage > 600",
    "SELECT t.name, p.name FROM teams t {join} players p ON p.team = t.id AND t.city = 'Graz'",
    "SELECT t.name FROM teams t {join} players p ON p.team = t.id WHERE p.id IS NULL",
    "SELECT t.name, COUNT(p.id) FROM teams t {join} players p ON p.team = t.id GROUP BY t.name HAVING COUNT(p.id) <> 1",
    "SELECT p.name, g.minute FROM players p {join} goals g ON g.player = p.id {join} teams t ON t.id = p.team WHERE COALESCE(g.minute, 0) < 60",
    "SELECT a.name, b.name FROM players a {join} players b ON a.age < b.age WHERE b.captain",
    "SELECT p.name FROM players p {join} teams t ON 1 = 1 WHERE t.id = 2 AND p.id < 3",
]


@pytest.mark.parametrize("words", ast.JOINS)
@pytest.mark.parametrize("query", QUERIES)
def test_the_optimizer_never_changes_a_result(query, words):
    sql = query.format(join=words)
    assert sorted(league().query(sql), key=repr) == sorted(league(optimized=False).query(sql), key=repr)


def test_joins_rows_that_fit():
    database = league()
    assert database.query("SELECT p.name, t.name FROM players p JOIN teams t ON p.team = t.id WHERE p.captain") == [("Ada", "Red"), ("Cleo", "Blue")]
    assert database.query("SELECT COUNT(*) FROM players p JOIN teams t ON p.team > t.id") == [(2,)]
    assert database.query("SELECT t.name, g.minute FROM teams t JOIN players p ON p.team = t.id JOIN goals g ON g.player = p.id ORDER BY 2") == [
        ("Red", 3), ("Red", 10), ("Red", 55), ("Blue", 88),
    ]


def test_stars_and_names_of_columns():
    result = league().execute("SELECT t.*, p.name AS player, age + 1 FROM teams t JOIN players p ON p.team = t.id WHERE p.id = 1")
    assert result.columns == ("id", "name", "city", "player", "age + 1")
    assert result.rows == ((1, "Red", "Graz", "Ada", 32),)
    assert len(league().execute("SELECT * FROM teams t JOIN players p ON p.team = t.id").columns) == 9


def test_sorts_and_cuts():
    database = league()
    assert database.query("SELECT name FROM players ORDER BY age DESC, name LIMIT 3") == [("Eve",), ("Ada",), ("Bo",)]
    assert database.query("SELECT name, age AS years FROM players ORDER BY years, 1 DESC LIMIT 2 OFFSET 1") == [("Dan", 19), ("Cleo", 24)]
    assert numbers(3, 1, 2).query("SELECT x * 10 FROM t ORDER BY -x") == [(30,), (20,), (10,)]


def test_groups():
    database = league()
    assert database.query("SELECT team, COUNT(*), MAX(age) FROM players GROUP BY team ORDER BY team") == [(None, 1, 40), (1, 3, 31), (2, 2, 24)]
    assert database.query("SELECT team FROM players GROUP BY team HAVING COUNT(*) > 1 + 1") == [(1,)]
    assert database.query("SELECT COUNT(DISTINCT team) FROM players WHERE team > 0") == [(2,)]
    assert database.query("SELECT SUM(id) / COUNT(*), MIN(name) FROM players") == [(3, "Ada")]
    assert database.query("SELECT COUNT(*), SUM(id) FROM players WHERE FALSE") == [(0, None)]
    assert database.query("SELECT age / 10 * 10 AS decade, COUNT(*) FROM players WHERE age > 0 GROUP BY age / 10 ORDER BY 1") == [(10, 1), (20, 2), (30, 1), (40, 1)]


def test_distinct():
    assert numbers(2, 1, 2, 1).query("SELECT DISTINCT x FROM t") == [(2,), (1,)]
    assert numbers(2, 1, 2, 1).query("SELECT DISTINCT x FROM t ORDER BY x") == [(1,), (2,)]


@pytest.mark.parametrize("sql, message", [
    ("SELECT * FROM nope", "There is no table nope"),
    ("SELECT nope FROM teams", "There is no column nope"),
    ("SELECT x.id FROM teams", "There is no table x in this statement"),
    ("SELECT name FROM teams t JOIN players p ON p.team = t.id", "Column name is in more than one table: t, p"),
    ("SELECT 1 FROM teams JOIN teams ON TRUE", "The name teams is used twice"),
    ("SELECT name, COUNT(*) FROM teams", "Column teams.name is neither in GROUP BY nor in a function such as COUNT"),
    ("SELECT 1 FROM teams WHERE COUNT(*) > 1", "COUNT(*) is not allowed in WHERE"),
    ("SELECT SUM(*) FROM teams", "SUM(*) makes no sense"),
    ("SELECT DISTINCT name FROM teams ORDER BY id", "With DISTINCT, ORDER BY can only use columns of the result"),
    ("SELECT name FROM teams ORDER BY 2", "The result has no column 2"),
    ("SELECT name FROM teams WHERE id", "Expected a condition, not 1"),
    ("SELECT *", "There is no table for *"),
])
def test_mistakes(sql, message):
    with pytest.raises(SqlError) as error:
        league().execute(sql)
    assert error.value.message == message

import pytest

from minisql import Database
from minisql.csvio import read_table, write_result
from minisql.dump import dump
from minisql.errors import SqlError
from minisql.shell import Shell
from tests.helpers import SETUP, league, numbers


def test_inserts_into_some_columns():
    database = league()
    assert database.execute("INSERT INTO players (name, id, wage) VALUES ('Gus', 7, 1 + 1), ('Hal', 8, NULL)").changed == 2
    assert database.query("SELECT * FROM players WHERE id = 7") == [(7, "Gus", None, None, 2.0, None)]


def test_updates_see_the_old_row():
    database = league()
    assert database.execute("UPDATE players SET age = age + 1, wage = age WHERE team = 1 AND age > 0").changed == 2
    assert database.query("SELECT age, wage FROM players WHERE id = 1") == [(32, 31.0)]
    assert database.query("SELECT name FROM players WHERE age = 25") == [("Bo",)]


def test_deletes():
    database = league()
    assert database.execute("DELETE FROM players WHERE age < 25").changed == 3
    assert database.query("SELECT name FROM players WHERE age > 0") == [("Ada",), ("Eve",)]
    assert database.execute("DELETE FROM players").changed == 3


@pytest.mark.parametrize("sql, message", [
    ("INSERT INTO teams VALUES (4, 'Pink', 'Wels'), (1, 'Red', 'Graz')", "teams has a row with id 1 already"),
    ("INSERT INTO teams VALUES (4, 'Pink', 'Wels'), (5, NULL, 'Graz')", "Column name cannot be NULL"),
    ("INSERT INTO teams VALUES (4, 'Pink', 'Wels'), (5, 'Grey', 1)", "Column city: 1 is INTEGER, not TEXT"),
    ("INSERT INTO teams (id, name) VALUES (4, 'Pink'), (5)", "Expected 2 values, not 1"),
    ("UPDATE teams SET id = 2", "teams has a row with id 2 already"),
    ("UPDATE teams SET nope = 2", "teams has no column nope"),
    ("DELETE FROM teams WHERE 1 / (id - 2) = 0", "Division by zero"),
])
def test_a_statement_that_fails_changes_nothing(sql, message):
    database = league()
    before = dump(database)
    with pytest.raises(SqlError) as error:
        database.execute(sql)
    assert error.value.message == message
    assert dump(database) == before
    assert database.query("SELECT name FROM teams WHERE id = 1") == [("Red",)]


def test_tables_and_indexes_have_their_own_names():
    database = league()
    for sql in ("CREATE TABLE teams (id INTEGER)", "CREATE INDEX players_age ON teams (city)", "DROP TABLE nope", "CREATE INDEX i ON teams (nope)", "CREATE TABLE t (a TEXT, a TEXT)"):
        with pytest.raises(SqlError):
            database.execute(sql)
    database.execute("DROP TABLE teams")
    with pytest.raises(SqlError):
        database.query("SELECT * FROM teams")


def test_an_index_gives_the_same_rows():
    plain, fast = numbers(5, 3, 8, 3, 1), numbers(5, 3, 8, 3, 1)
    fast.execute("CREATE INDEX by_x ON t (x)")
    for condition in ("x = 3", "x < 5", "x <= 5", "x > 3", "x >= 3", "x BETWEEN 2 AND 5", "x = 7", "4 > x", "x = 3.0"):
        assert fast.query(f"SELECT x FROM t WHERE {condition}") == plain.query(f"SELECT x FROM t WHERE {condition}"), condition


def test_a_dump_makes_the_same_database():
    database = league()
    script = dump(database)
    again = Database()
    again.script(script)
    assert dump(again) == script
    assert again.query("SELECT * FROM players") == database.query("SELECT * FROM players")


def test_csv_files():
    table = read_table("sales", "Name,Unit price,Sold,Open\nTea,2.5,3,true\n\"Milk, fresh\",1,,False\n")
    assert [(column.name, column.type) for column in table.columns] == [("name", "TEXT"), ("unit_price", "REAL"), ("sold", "INTEGER"), ("open", "BOOLEAN")]
    assert list(table.rows.values()) == [("Tea", 2.5, 3, True), ("Milk, fresh", 1.0, None, False)]
    result = league().execute("SELECT name, city FROM teams WHERE id > 1")
    assert write_result(result) == "name,city\nBlue,Linz\nGreen,\n"
    for text in ("", "a,b\n1\n", "1st\nx\n"):
        with pytest.raises(SqlError):
            read_table("t", text)


def test_the_shell():
    shell = Shell(read_file=lambda name: "a,b\n1,x\n")
    assert [shell.feed(line) for line in SETUP.strip().splitlines()[-1:]] == ["Line 1: There is no table goals"[8:]]
    assert shell.feed("CREATE TABLE t (a INTEGER, b TEXT);") == "0 rows changed"
    assert shell.feed("INSERT INTO t VALUES (10, 'x'),") == ""
    assert shell.feed("(5, NULL);") == "2 rows changed"
    assert shell.feed("SELECT * FROM t;").splitlines() == [" a  b", "--  ----", "10  x", " 5  NULL", "(2 rows)"]
    assert shell.feed(".csv") == "Results are CSV now"
    assert shell.feed("SELECT * FROM t;") == "a,b\n10,x\n5,"
    assert shell.feed(".load file.csv other") == "1 rows"
    assert shell.feed(".tables") == "t: 2\nother: 1"
    assert shell.feed("SELECT 1 +;") == "Line 1: Expected a value, not \";\"\nSELECT 1 +;\n          ^"
    assert shell.feed(".help").startswith("A statement ends")

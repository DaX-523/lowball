from minisql import Database

SETUP = """
CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT);
CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT NOT NULL, team INTEGER, age INTEGER, wage REAL, captain BOOLEAN);
CREATE TABLE goals (player INTEGER, minute INTEGER);
CREATE INDEX players_age ON players (age);
CREATE INDEX goals_player ON goals (player);
INSERT INTO teams VALUES (1, 'Red', 'Graz'), (2, 'Blue', 'Linz'), (3, 'Green', NULL);
INSERT INTO players VALUES
  (1, 'Ada', 1, 31, 900.5, TRUE), (2, 'Bo', 1, 24, 500, FALSE), (3, 'Cleo', 2, 24, 700, TRUE),
  (4, 'Dan', 2, 19, NULL, FALSE), (5, 'Eve', NULL, 40, 100, NULL), (6, 'Fay', 1, NULL, 650, FALSE);
INSERT INTO goals VALUES (1, 10), (1, 55), (3, 88), (6, 3), (NULL, 90);
"""


def league(optimized=True):
    """Two teams with players, one team without, and one player without a team."""
    database = Database(optimized)
    database.script(SETUP)
    return database


def numbers(*values, optimized=True):
    """A table `t` with one column `x`."""
    database = Database(optimized)
    database.execute("CREATE TABLE t (x INTEGER)")
    for value in values:
        database.execute(f"INSERT INTO t VALUES ({'NULL' if value is None else value})")
    return database

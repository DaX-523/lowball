# minisql

A small SQL database that lives in memory. It is for reports and for learning, so the code is short and has no dependencies. It needs Python 3.11, and the tests need pytest.

```python
from minisql import Database

db = Database()
db.execute("CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL)")
db.execute("INSERT INTO teams VALUES (1, 'Red'), (2, 'Blue')")
db.query("SELECT name FROM teams WHERE id > 1")  # [('Blue',)]
```

```
python3 -m pytest -q
python3 -m minisql.shell
```

## The way of a statement

| File | What it does |
|---|---|
| `minisql/tokens.py` | Text to tokens |
| `minisql/parser.py`, `minisql/ast.py` | Tokens to a tree |
| `minisql/planner.py` | A SELECT to steps, such as scan, filter, join and sort |
| `minisql/optimizer.py` | The same steps, but faster |
| `minisql/executor.py` | Runs the steps |
| `minisql/expressions.py`, `minisql/functions.py`, `minisql/values.py` | What an expression gives for one row |
| `minisql/table.py`, `minisql/index.py` | Where the rows are |
| `minisql/database.py` | All of it together, and INSERT, UPDATE and DELETE |

`minisql/explain.py`, `minisql/printer.py`, `minisql/csvio.py`, `minisql/dump.py` and `minisql/shell.py` show things to people.

## What it knows

- `SELECT` with `DISTINCT`, `JOIN ... ON`, `LEFT JOIN ... ON`, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `LIMIT` and `OFFSET`
- `INSERT`, `UPDATE`, `DELETE`, `CREATE TABLE`, `CREATE INDEX`, `DROP TABLE` and `EXPLAIN`
- `INTEGER`, `REAL`, `TEXT` and `BOOLEAN`

## Rules

- **NULL means that nobody knows.** A comparison with NULL gives NULL, and so does NOT NULL. A row only stays if its condition is TRUE. Functions such as `COUNT(x)` and `AVG(x)` leave out NULL, and `COUNT(*)` counts rows. `x BETWEEN a AND b` means the same as `x >= a AND x <= b`, and FALSE AND NULL is FALSE. In `GROUP BY` and `DISTINCT` all NULLs belong together. `ORDER BY` puts them first, and with `DESC` last.
- **An index or the optimizer never changes a result**, only the time it takes. `Database(optimized=False)` is there to compare.
- A statement that fails changes nothing.
- An error says what is wrong in plain words.

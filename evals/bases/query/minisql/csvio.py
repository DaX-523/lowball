"""Tables from and to CSV files."""
import csv
import io
import re

from minisql.ast import ColumnDefinition
from minisql.errors import SqlError
from minisql.table import Table
from minisql.values import show

_READERS = (
    ("INTEGER", re.compile(r"[+-]?\d+"), int),
    ("REAL", re.compile(r"[+-]?\d+(\.\d+)?"), float),
    ("BOOLEAN", re.compile(r"true|false", re.IGNORECASE), lambda text: text.lower() == "true"),
    ("TEXT", re.compile(r".*", re.DOTALL), str),
)


def read_table(name, text):
    """The first line has the names. An empty cell is NULL, and each column gets the first type that fits all its cells."""
    lines = list(csv.reader(io.StringIO(text)))
    if not lines:
        raise SqlError("The file is empty")
    head, *rows = lines
    rows = [row for row in rows if row]
    for number, row in enumerate(rows, start=2):
        if len(row) != len(head):
            raise SqlError(f"Row {number} has {len(row)} cells, not {len(head)}")
    columns, readers = [], []
    for position, title in enumerate(head):
        cells = [row[position] for row in rows if row[position] != ""]
        kind, _pattern, read = next(entry for entry in _READERS if all(entry[1].fullmatch(cell) for cell in cells))
        columns.append(ColumnDefinition(_name(title), kind if cells else "TEXT"))
        readers.append(read)
    table = Table(name, columns)
    for row in rows:
        table.insert([None if cell == "" else read(cell) for cell, read in zip(row, readers)])
    return table


def write_result(result):
    """NULL is an empty cell."""
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(result.columns)
    writer.writerows(["" if value is None else show(value) for value in row] for row in result.rows)
    return out.getvalue()


def _name(title):
    """`Unit price` becomes `unit_price`."""
    name = re.sub(r"[^a-z0-9]+", "_", title.strip().lower()).strip("_")
    if not name or name[0].isdigit():
        raise SqlError(f'"{title}" cannot be the name of a column')
    return name

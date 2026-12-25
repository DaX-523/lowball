"""A whole database as a script that makes it again."""
from minisql.tokens import KEYWORDS
from minisql.values import quote


def dump(database):
    lines = []
    for table in database.tables.values():
        lines.append(f"CREATE TABLE {_name(table.name)} ({', '.join(_column(column) for column in table.columns)});")
        for index in table.indexes.values():
            if index.name != f"{table.name}_key":
                lines.append(f"CREATE INDEX {_name(index.name)} ON {_name(table.name)} ({_name(index.column)});")
        rows = [f"({', '.join(quote(value) for value in row)})" for row in table.rows.values()]
        if rows:
            lines.append(f"INSERT INTO {_name(table.name)} VALUES\n  " + ",\n  ".join(rows) + ";")
    return "\n".join(lines) + "\n"


def _column(column):
    ending = " PRIMARY KEY" if column.primary else " NOT NULL" if column.required else ""
    return f"{_name(column.name)} {column.type}{ending}"


def _name(name):
    """With quotes if it would not be a name otherwise."""
    plain = name.replace("_", "a").isalnum() and name.isascii() and not name[0].isdigit() and name == name.lower()
    return name if plain and name.upper() not in KEYWORDS else f'"{name}"'

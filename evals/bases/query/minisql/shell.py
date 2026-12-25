"""The command line: `python3 -m minisql.shell [script.sql]`."""
import sys
from pathlib import Path

from minisql.csvio import read_table, write_result
from minisql.database import Database
from minisql.dump import dump
from minisql.errors import SqlError
from minisql.values import is_number, show

HELP = """A statement ends with a semicolon. These work too:
  .tables             all tables, and how many rows they have
  .schema             their columns
  .load <file> <name> makes a table from a CSV file
  .csv                shows results as CSV, or as a table again
  .dump               everything as a script"""


def format_result(result):
    """Columns with numbers go to the right."""
    if not result.columns:
        return f"{result.changed} rows changed" if result.changed != 1 else "1 row changed"
    cells = [[show(value) for value in row] for row in result.rows]
    widths = [max(len(row[column]) for row in [result.columns, *cells]) for column in range(len(result.columns))]
    right = [any(is_number(row[column]) for row in result.rows) for column in range(len(result.columns))]

    def line(row):
        return "  ".join(cell.rjust(width) if numbers else cell.ljust(width) for cell, width, numbers in zip(row, widths, right)).rstrip()

    count = f"({len(cells)} row{'' if len(cells) == 1 else 's'})"
    return "\n".join([line(result.columns), "  ".join("-" * width for width in widths), *(line(row) for row in cells), count])


class Shell:
    def __init__(self, database=None, read_file=lambda name: Path(name).read_text(encoding="utf-8")):
        self.database = database or Database()
        self._read_file = read_file
        self._csv = False
        self._waiting = ""

    def feed(self, line):
        """Takes one line, and returns what to print. A statement can go over several lines."""
        if not self._waiting and line.startswith("."):
            return self._command(line.split())
        self._waiting += line + "\n"
        if not line.rstrip().endswith(";"):
            return ""
        text, self._waiting = self._waiting, ""
        try:
            results = self.database.script(text)
        except SqlError as error:
            return error.explain(text)
        return "\n".join(write_result(result).rstrip("\n") if self._csv and result.columns else format_result(result) for result in results)

    def _command(self, words):
        try:
            match words:
                case [".tables"]:
                    return "\n".join(f"{name}: {len(table.rows)}" for name, table in self.database.tables.items()) or "There are no tables"
                case [".schema"]:
                    return "\n".join(
                        f"{name} ({', '.join(f'{column.name} {column.type}' for column in table.columns)})" for name, table in self.database.tables.items()
                    )
                case [".load", file, name]:
                    if name in self.database.tables:
                        return f"There is a table {name} already"
                    self.database.tables[name] = read_table(name, self._read_file(file))
                    return f"{len(self.database.tables[name].rows)} rows"
                case [".csv"]:
                    self._csv = not self._csv
                    return "Results are CSV now" if self._csv else "Results are tables now"
                case [".dump"]:
                    return dump(self.database).rstrip("\n")
        except (SqlError, OSError) as error:
            return str(error)
        return HELP


def main(argv):
    shell = Shell()
    lines = Path(argv[0]).read_text(encoding="utf-8").splitlines() if argv else sys.stdin
    for line in lines:
        text = shell.feed(line.rstrip("\n"))
        if text:
            print(text)


if __name__ == "__main__":
    main(sys.argv[1:])

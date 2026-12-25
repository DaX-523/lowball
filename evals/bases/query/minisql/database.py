from dataclasses import dataclass

from minisql import ast
from minisql.errors import SqlError
from minisql.executor import row_of, run
from minisql.explain import explain
from minisql.expressions import evaluate, is_true
from minisql.optimizer import optimize
from minisql.parser import parse, parse_script
from minisql.planner import plan, qualify
from minisql.table import Table


@dataclass(frozen=True)
class Result:
    columns: tuple = ()
    rows: tuple = ()
    #: How many rows a statement has added, changed or removed.
    changed: int = 0

    def value(self):
        """The only value of a result with one row and one column."""
        if len(self.rows) != 1 or len(self.columns) != 1:
            raise SqlError(f"Expected one value, not {len(self.rows)} rows with {len(self.columns)} columns")
        return self.rows[0][0]

    def dicts(self):
        return [dict(zip(self.columns, row)) for row in self.rows]


class Database:
    """`optimized=False` runs every plan as it is written. That is slower, but the result is the same."""

    def __init__(self, optimized=True):
        self.tables = {}
        self.optimized = optimized

    def execute(self, sql):
        """Runs one statement. If it fails, nothing has changed."""
        return self._run(parse(sql))

    def script(self, sql):
        """Runs several statements, and returns the result of each."""
        return [self._run(statement) for statement in parse_script(sql)]

    def query(self, sql):
        """Only the rows."""
        return list(self.execute(sql).rows)

    def table(self, name):
        if name not in self.tables:
            raise SqlError(f"There is no table {name}")
        return self.tables[name]

    def _run(self, statement):
        match statement:
            case ast.Select():
                steps = self._plan(statement)
                return Result(_names(steps), tuple(run(steps, self.tables)))
            case ast.Explain(select):
                return Result(("plan",), tuple((line,) for line in explain(self._plan(select))))
            case ast.CreateTable(name, columns):
                if name in self.tables:
                    raise SqlError(f"There is a table {name} already")
                self.tables[name] = Table(name, columns)
            case ast.DropTable(name):
                self.table(name)
                del self.tables[name]
            case ast.CreateIndex(name, table, column):
                if any(name in other.indexes for other in self.tables.values()):
                    raise SqlError(f"There is an index {name} already")
                self.table(table).add_index(name, column)
            case _:
                return self._change(statement)
        return Result()

    def _plan(self, select):
        steps = plan(select, self.tables)
        return optimize(steps, self.tables) if self.optimized else steps

    def _change(self, statement):
        table = self.table(statement.table)
        before = table.copy()
        try:
            match statement:
                case ast.Insert():
                    changed = _insert(table, statement)
                case ast.Update():
                    changed = _update(table, statement)
                case ast.Delete():
                    changed = _delete(table, statement)
        except SqlError:
            self.tables[statement.table] = before
            raise
        return Result(changed=changed)


def _names(step):
    while not hasattr(step, "names"):
        step = step.input
    return step.names


def _insert(table, statement):
    columns = statement.columns or tuple(table.names)
    for column in columns:
        table.position(column)
    if len(set(columns)) < len(columns):
        raise SqlError("A column is there twice")
    for row in statement.rows:
        if len(row) != len(columns):
            raise SqlError(f"Expected {len(columns)} values, not {len(row)}")
        values = {column: evaluate(qualify(expression, {}), {}) for column, expression in zip(columns, row)}
        table.insert([values.get(name) for name in table.names])
    return len(statement.rows)


def _matching(table, where):
    """The ids and the rows that a condition is about."""
    condition = None if where is None else qualify(where, {table.name: table.names})
    rows = [(row_id, row_of(table, table.name, row)) for row_id, row in table.rows.items()]
    return [(row_id, row) for row_id, row in rows if condition is None or is_true(condition, row)]


def _update(table, statement):
    changes = {name: qualify(expression, {table.name: table.names}) for name, expression in statement.changes}
    for name in changes:
        table.position(name)
    found = _matching(table, statement.where)
    for row_id, row in found:
        new = {name: evaluate(expression, row) for name, expression in changes.items()}
        table.update(row_id, [new[name] if name in new else value for name, value in zip(table.names, table.rows[row_id])])
    return len(found)


def _delete(table, statement):
    found = _matching(table, statement.where)
    for row_id, _row in found:
        table.delete(row_id)
    return len(found)

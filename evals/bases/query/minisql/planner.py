"""Turns a SELECT into steps. Each step takes the rows of the steps inside it."""
from dataclasses import dataclass

from minisql import ast
from minisql.errors import SqlError
from minisql.functions import AGGREGATES
from minisql.printer import show_expression


@dataclass(frozen=True)
class Nothing:
    """One row without columns, for a SELECT without FROM."""

    label = "One row"
    inputs = ()
    aliases = frozenset()


@dataclass(frozen=True)
class Scan:
    table: str
    alias: str
    inputs = ()

    @property
    def label(self):
        return f"Scan {self.table}{f' as {self.alias}' if self.alias != self.table else ''}"

    @property
    def aliases(self):
        return frozenset([self.alias])


@dataclass(frozen=True)
class IndexScan(Scan):
    """The rows from `low` to `high`. `ast.Literal(None)` is for no limit."""

    column: str = ""
    low: ast.Literal = ast.Literal(None)
    high: ast.Literal = ast.Literal(None)
    with_low: bool = True
    with_high: bool = True

    @property
    def label(self):
        if self.low == self.high:
            limits = f"{self.column} = {show_expression(self.low)}"
        else:
            above = "" if self.low.value is None else f"{show_expression(self.low)} <{'=' if self.with_low else ''} "
            below = "" if self.high.value is None else f" <{'=' if self.with_high else ''} {show_expression(self.high)}"
            limits = f"{above}{self.column}{below}"
        return f"{super().label} by index, {limits}"


class _OneInput:
    @property
    def inputs(self):
        return (self.input,)

    @property
    def aliases(self):
        return self.input.aliases


@dataclass(frozen=True)
class Filter(_OneInput):
    input: object
    condition: object

    @property
    def label(self):
        return f"Filter {show_expression(self.condition)}"


@dataclass(frozen=True)
class Join:
    left: object
    right: object
    condition: object
    kind: str = "inner"

    @property
    def label(self):
        return f"{self.kind.capitalize()} join on {show_expression(self.condition)}"

    @property
    def inputs(self):
        return (self.left, self.right)

    @property
    def aliases(self):
        return self.left.aliases | self.right.aliases


@dataclass(frozen=True)
class Aggregate(_OneInput):
    input: object
    #: One group for each combination of these. Without any there is one group with all rows.
    keys: tuple
    calls: tuple

    @property
    def label(self):
        what = ", ".join(show_expression(call) for call in self.calls) or "nothing"
        return f"Work out {what}{' for each ' + ', '.join(show_expression(key) for key in self.keys) if self.keys else ''}"


@dataclass(frozen=True)
class Sort(_OneInput):
    input: object
    order: tuple

    @property
    def label(self):
        return "Sort by " + ", ".join(show_expression(entry.expression) + (" DESC" if entry.descending else "") for entry in self.order)


@dataclass(frozen=True)
class Project(_OneInput):
    """From here on, a row is a tuple with these columns."""

    input: object
    names: tuple
    expressions: tuple

    @property
    def label(self):
        return "Columns " + ", ".join(self.names)


@dataclass(frozen=True)
class Distinct(_OneInput):
    input: object
    label = "Distinct"


@dataclass(frozen=True)
class Limit(_OneInput):
    input: object
    count: int | None
    offset: int

    @property
    def label(self):
        return f"Skip {self.offset}, take {'all' if self.count is None else self.count}"


def is_aggregate(node):
    return isinstance(node, ast.Call) and node.name in AGGREGATES


def qualify(node, columns):
    """The same expression, where each column says which table it is from. `columns` has the names for each alias."""
    if isinstance(node, ast.Column):
        if node.table is not None and node.table not in columns:
            raise SqlError(f"There is no table {node.table} in this statement")
        found = [alias for alias, names in columns.items() if node.name in names and node.table in (None, alias)]
        if not found:
            raise SqlError(f"There is no column {show_expression(node)}")
        if len(found) > 1:
            raise SqlError(f"Column {node.name} is in more than one table: {', '.join(found)}")
        return ast.Column(node.name, found[0])
    return ast.rebuild(node, lambda child: qualify(child, columns))


def plan(select, tables):
    """`tables` has all tables by name."""
    step, columns = _sources(select, tables)
    if select.where is not None:
        condition = qualify(select.where, columns)
        _no_aggregates(condition, "WHERE")
        step = Filter(step, condition)
    names, expressions = _outputs(select, columns)
    order = tuple(ast.Order(_ordered(entry.expression, names, expressions, columns), entry.descending) for entry in select.order)
    having = None if select.having is None else qualify(select.having, columns)
    group = tuple(qualify(key, columns) for key in select.group)
    for key in group:
        _no_aggregates(key, "GROUP BY")
    later = [*expressions, *(entry.expression for entry in order), *([] if having is None else [having])]
    calls = tuple(dict.fromkeys(node for expression in later for node in ast.walk(expression) if is_aggregate(node)))
    if group or calls or having is not None:
        for call in calls:
            _check_call(call)
        for expression in later:
            _only_known(expression, group)
        step = Aggregate(step, group, calls)
    if having is not None:
        step = Filter(step, having)
    if order:
        step = Sort(step, order)
    step = Project(step, names, expressions)
    if select.distinct:
        if any(entry.expression not in expressions for entry in order):
            raise SqlError("With DISTINCT, ORDER BY can only use columns of the result")
        step = Distinct(step)
    if select.limit is not None or select.offset:
        step = Limit(step, select.limit, select.offset)
    return step


def _sources(select, tables):
    if select.source is None:
        return Nothing(), {}
    columns = {}

    def scan(source):
        if source.table not in tables:
            raise SqlError(f"There is no table {source.table}")
        if source.alias in columns:
            raise SqlError(f"The name {source.alias} is used twice")
        columns[source.alias] = tables[source.table].names
        return Scan(source.table, source.alias)

    step = scan(select.source)
    for join in select.joins:
        right = scan(join.source)
        condition = qualify(join.condition, columns)
        _no_aggregates(condition, "ON")
        step = Join(step, right, condition, join.kind)
    return step, columns


def _outputs(select, columns):
    names, expressions = [], []
    for output in select.outputs:
        if isinstance(output.expression, ast.Star):
            wanted = output.expression.table
            if not columns or (wanted is not None and wanted not in columns):
                raise SqlError(f"There is no table for {show_expression(output.expression)}")
            for alias in columns if wanted is None else [wanted]:
                names.extend(columns[alias])
                expressions.extend(ast.Column(name, alias) for name in columns[alias])
        else:
            expression = output.expression
            names.append(output.alias or (expression.name if isinstance(expression, ast.Column) else show_expression(expression).lower()))
            expressions.append(qualify(expression, columns))
    return tuple(names), tuple(expressions)


def _ordered(node, names, expressions, columns):
    """ORDER BY can use the number or the name of a column of the result, or any other expression."""
    if isinstance(node, ast.Literal) and type(node.value) is int:
        if not 1 <= node.value <= len(expressions):
            raise SqlError(f"The result has no column {node.value}")
        return expressions[node.value - 1]
    if isinstance(node, ast.Column) and node.table is None and names.count(node.name) == 1:
        return expressions[names.index(node.name)]
    return qualify(node, columns)


def _no_aggregates(node, where):
    call = next((part for part in ast.walk(node) if is_aggregate(part)), None)
    if call:
        raise SqlError(f"{show_expression(call)} is not allowed in {where}")


def _check_call(call):
    if len(call.args) != 1:
        raise SqlError(f"{call.name.upper()} takes one value")
    if isinstance(call.args[0], ast.Star) and (call.name != "count" or call.distinct):
        raise SqlError(f"{show_expression(call)} makes no sense")
    _no_aggregates(call.args[0], call.name.upper())


def _only_known(node, group):
    """After GROUP BY, a column has more than one value in a group unless the group is made by it."""
    if node in group or is_aggregate(node):
        return
    if isinstance(node, ast.Column):
        raise SqlError(f"Column {show_expression(node)} is neither in GROUP BY nor in a function such as COUNT")
    for child in ast.children(node):
        _only_known(child, group)

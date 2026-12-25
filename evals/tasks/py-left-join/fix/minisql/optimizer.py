"""Makes a plan faster. The result has to stay the same, row for row."""
from dataclasses import replace

from minisql import ast
from minisql.conditions import combine, split, tables_in
from minisql.errors import SqlError
from minisql.expressions import evaluate
from minisql.planner import Aggregate, Filter, IndexScan, Join, Scan

_FLIPPED = {"=": "=", "<": ">", "<=": ">=", ">": "<", ">=": "<="}


def optimize(plan, tables):
    return _use_indexes(_push_down(_fold_all(plan), []), tables)


def fold(node):
    """Works out everything that is the same for all rows."""
    node = ast.rebuild(node, fold)
    if isinstance(node, (ast.Literal, ast.Column, ast.Star)) or not all(isinstance(child, ast.Literal) for child in ast.children(node)):
        return node
    try:
        return ast.Literal(evaluate(node, {}))
    except SqlError:
        # It may never be needed. If it is, the error comes then.
        return node


def _fold_all(step):
    match step:
        case Filter(source, condition) if not isinstance(source, Aggregate):
            return Filter(_fold_all(source), fold(condition))
        case Join():
            return replace(step, left=_fold_all(step.left), right=_fold_all(step.right), condition=fold(step.condition))
    # The steps after an Aggregate find its values by their expression, so those stay as they are.
    return replace(step, input=_fold_all(step.input)) if step.inputs else step


def _push_down(step, conditions):
    """Moves conditions as near to the tables as possible, so that fewer rows get into a join."""
    match step:
        case Filter(source, condition) if not isinstance(source, Aggregate):
            return _push_down(source, [*conditions, *split(condition)])
        case Join(left, right, condition, "left"):
            # What comes from above is for the finished rows. Only the part about the left side can go first.
            for_left = [part for part in conditions if tables_in(part) <= left.aliases]
            above = _needed([part for part in conditions if part not in for_left])
            # ON never removes a row of the left side, so only the part about the right side can go down.
            own = _needed(split(condition))
            for_right = [part for part in own if tables_in(part) <= right.aliases]
            here = [part for part in own if part not in for_right]
            joined = replace(step, left=_push_down(left, for_left), right=_push_down(right, for_right), condition=combine(here))
            return Filter(joined, combine(above)) if above else joined
        case Join(left, right, condition):
            everything = _needed([*conditions, *split(condition)])
            for_left = [part for part in everything if tables_in(part) <= left.aliases]
            for_right = [part for part in everything if part not in for_left and tables_in(part) <= right.aliases]
            here = [part for part in everything if part not in for_left and part not in for_right]
            return replace(step, left=_push_down(left, for_left), right=_push_down(right, for_right), condition=combine(here))
    if step.inputs:
        step = replace(step, input=_push_down(step.input, []))
    wanted = _needed(conditions)
    return Filter(step, combine(wanted)) if wanted else step


def _needed(conditions):
    """Without those that are always TRUE."""
    return [part for part in conditions if not (isinstance(part, ast.Literal) and part.value is True)]


def _use_indexes(step, tables):
    match step:
        case Filter(Scan(table, alias) as scan, condition):
            parts = split(condition)
            for number, part in enumerate(parts):
                found = _index_scan(scan, part, tables[table])
                if found:
                    rest = parts[:number] + parts[number + 1 :]
                    return Filter(found, combine(rest)) if rest else found
            return step
        case Join():
            return replace(step, left=_use_indexes(step.left, tables), right=_use_indexes(step.right, tables))
    return replace(step, input=_use_indexes(step.input, tables)) if step.inputs else step


def _index_scan(scan, condition, table):
    """The scan that finds exactly the rows for this condition, or None if no index helps."""
    match condition:
        case ast.Binary(operator, ast.Column(name, _), ast.Literal() as value) if operator in _FLIPPED:
            pass
        case ast.Binary(operator, ast.Literal() as value, ast.Column(name, _)) if operator in _FLIPPED:
            operator = _FLIPPED[operator]
        case ast.Between(ast.Column(name, _), ast.Literal() as low, ast.Literal() as high, False):
            if table.index_on(name) and _fits(table, name, low) and _fits(table, name, high):
                return IndexScan(scan.table, scan.alias, name, low, high)
            return None
        case _:
            return None
    if not table.index_on(name) or not _fits(table, name, value):
        return None
    if operator == "=":
        return IndexScan(scan.table, scan.alias, name, value, value)
    if operator in ("<", "<="):
        return IndexScan(scan.table, scan.alias, name, high=value, with_high=operator == "<=")
    return IndexScan(scan.table, scan.alias, name, low=value, with_low=operator == ">=")


def _fits(table, column, literal):
    """A NULL or a value of another type is left to the filter, which knows what to do."""
    kind = table.columns[table.position(column)].type
    wanted = {"INTEGER": (int, float), "REAL": (int, float), "TEXT": (str,), "BOOLEAN": (bool,)}[kind]
    return type(literal.value) in wanted

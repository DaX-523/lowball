"""Runs a plan. Until the columns are chosen, a row is a dictionary with a value for each expression that is known."""
from itertools import islice

from minisql import ast
from minisql.conditions import combine, equal_pairs
from minisql.expressions import evaluate, is_true
from minisql.functions import call_aggregate
from minisql.planner import Aggregate, Distinct, Filter, IndexScan, Join, Limit, Nothing, Project, Scan, Sort
from minisql.values import identity, sort_key


def run(step, tables):
    """Yields the rows of a step."""
    match step:
        case Nothing():
            yield {}
        case IndexScan():
            yield from _index_scan(step, tables[step.table])
        case Scan(table, alias):
            for row in tables[table].rows.values():
                yield row_of(tables[table], alias, row)
        case Filter(source, condition):
            yield from (row for row in run(source, tables) if is_true(condition, row))
        case Join():
            yield from _join(step, tables)
        case Aggregate():
            yield from _aggregate(step, tables)
        case Sort(source, order):
            rows = list(run(source, tables))
            # Python keeps the order of equal rows, so the last expression goes first.
            for entry in reversed(order):
                rows.sort(key=lambda row, entry=entry: sort_key(evaluate(entry.expression, row)), reverse=entry.descending)
            yield from rows
        case Project(source, _, expressions):
            yield from (tuple(evaluate(expression, row) for expression in expressions) for row in run(source, tables))
        case Distinct(source):
            seen = set()
            for row in run(source, tables):
                key = tuple(identity(value) for value in row)
                if key not in seen:
                    seen.add(key)
                    yield row
        case Limit(source, count, offset):
            yield from islice(run(source, tables), offset, None if count is None else offset + count)


def row_of(table, alias, values):
    return {ast.Column(name, alias): value for name, value in zip(table.names, values)}


def _index_scan(step, table):
    index = table.index_on(step.column)
    ids = index.between(step.low.value, step.high.value, step.with_low, step.with_high)
    # In the order of the table, as without an index.
    for row_id in sorted(ids):
        yield row_of(table, step.alias, table.rows[row_id])


def _join(step, tables):
    """Puts the rows of the right side into groups first, if there is something to compare with `=`."""
    pairs, rest = equal_pairs(step.condition, step.left.aliases, step.right.aliases)
    condition = combine(rest)
    groups = {}
    for row in run(step.right, tables):
        key = _key((right for _left, right in pairs), row)
        if key is not None:
            groups.setdefault(key, []).append(row)
    nobody = _empty(step.right, tables) if step.kind == "left" else None
    for left in run(step.left, tables):
        alone = True
        for right in groups.get(_key((left_side for left_side, _right in pairs), left), ()):
            row = left | right
            if is_true(condition, row):
                alone = False
                yield row
        if alone and nobody is not None:
            yield left | nobody


def _empty(step, tables):
    """A row of this step with NULL in every column."""
    if isinstance(step, Scan):
        return row_of(tables[step.table], step.alias, [None] * len(tables[step.table].names))
    return {column: None for inner in step.inputs for column in _empty(inner, tables)}


def _key(expressions, row):
    """None if one of the values is NULL, because NULL is not equal to anything."""
    values = [evaluate(expression, row) for expression in expressions]
    return None if None in values else tuple(identity(value) for value in values)


def _aggregate(step, tables):
    groups = {}
    for row in run(step.input, tables):
        values = [evaluate(key, row) for key in step.keys]
        groups.setdefault(tuple(identity(value) for value in values), (values, []))[1].append(row)
    if not step.keys and not groups:
        groups[()] = ([], [])
    for values, rows in groups.values():
        yield dict(zip(step.keys, values)) | {call: _call(call, rows) for call in step.calls}


def _call(call, rows):
    [arg] = call.args
    if isinstance(arg, ast.Star):
        return len(rows)
    return call_aggregate(call.name, [evaluate(arg, row) for row in rows], call.distinct)

"""Takes conditions apart and puts them together."""
from minisql import ast


def split(condition):
    """`a AND b AND c` as a list. All of them have to be TRUE."""
    if isinstance(condition, ast.Binary) and condition.operator == "AND":
        return [*split(condition.left), *split(condition.right)]
    return [condition]


def combine(conditions):
    """The other way round. Nothing at all is TRUE."""
    result = None
    for condition in conditions:
        result = condition if result is None else ast.Binary("AND", result, condition)
    return ast.Literal(True) if result is None else result


def tables_in(node):
    """The aliases of all tables that an expression needs."""
    return frozenset(part.table for part in ast.walk(node) if isinstance(part, ast.Column))


def equal_pairs(condition, left, right):
    """Splits a join condition into pairs `(a, b)` where a is from the left and b from the right, and the rest."""
    pairs, rest = [], []
    for part in split(condition):
        if isinstance(part, ast.Binary) and part.operator == "=":
            first, second = tables_in(part.left), tables_in(part.right)
            if first and second and first <= left and second <= right:
                pairs.append((part.left, part.right))
                continue
            if first and second and first <= right and second <= left:
                pairs.append((part.right, part.left))
                continue
        rest.append(part)
    return pairs, rest

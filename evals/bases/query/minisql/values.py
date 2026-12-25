"""What can be in a cell: whole numbers, decimal numbers, texts, TRUE, FALSE and NULL, which is None."""
from minisql.errors import SqlError


def type_of(value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "BOOLEAN"
    return {int: "INTEGER", float: "REAL", str: "TEXT"}[type(value)]


def is_number(value):
    return type(value) in (int, float)


def compare(left, right):
    """-1, 0 or 1, or None if one of them is NULL: then nobody knows."""
    if left is None or right is None:
        return None
    if type_of(left) != type_of(right) and not (is_number(left) and is_number(right)):
        raise SqlError(f"Cannot compare {type_of(left)} with {type_of(right)}")
    return (left > right) - (left < right)


def sort_key(value):
    """For sorting. NULL comes before everything else."""
    return (0,) if value is None else (1, value)


def identity(value):
    """Two values are the same in DISTINCT and GROUP BY if these are. NULL is the same as NULL there."""
    return isinstance(value, bool), value


def convert(value, wanted):
    """A value for a column of this type. A whole number fits into a REAL column."""
    if value is None or type_of(value) == wanted:
        return value
    if wanted == "REAL" and type(value) is int:
        return float(value)
    raise SqlError(f"{show(value)} is {type_of(value)}, not {wanted}")


def show(value):
    """As in the result of a query."""
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    return str(value)


def quote(value):
    """As in a statement."""
    return "'" + value.replace("'", "''") + "'" if isinstance(value, str) else show(value)

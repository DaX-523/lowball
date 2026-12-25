"""The functions that a statement can call. A new one only needs an entry in one of the two tables."""
from collections.abc import Callable
from dataclasses import dataclass

from minisql.errors import SqlError
from minisql.values import compare, identity, is_number, show, sort_key, type_of


@dataclass(frozen=True)
class Scalar:
    """Makes one value from the values of one row."""

    run: Callable
    least: int = 1
    most: int = 1
    #: Most functions give NULL if one of their values is NULL. These look at it themselves.
    sees_null: bool = False


def _text(value):
    if not isinstance(value, str):
        raise SqlError(f"Expected TEXT, not {type_of(value)}")
    return value


def _number(value):
    if not is_number(value):
        raise SqlError(f"Expected a number, not {type_of(value)}")
    return value


def _round(value, digits=0):
    """Half goes away from zero."""
    factor = 10 ** _number(digits)
    size = int(abs(_number(value)) * factor + 0.5) / factor
    result = size if value >= 0 else -size
    return int(result) if digits <= 0 else result


def _substr(text, start, length=None):
    """The first character is 1."""
    if start < 1 or (length is not None and length < 0):
        raise SqlError("SUBSTR starts at 1, and its length is 0 or more")
    return _text(text)[start - 1 : None if length is None else start - 1 + length]


SCALARS = {
    "abs": Scalar(lambda value: abs(_number(value))),
    "coalesce": Scalar(lambda *values: next((value for value in values if value is not None), None), 1, 99, True),
    "length": Scalar(lambda text: len(_text(text))),
    "lower": Scalar(lambda text: _text(text).lower()),
    "nullif": Scalar(lambda left, right: None if compare(left, right) == 0 else left, 2, 2, True),
    "replace": Scalar(lambda text, old, new: _text(text).replace(_text(old), _text(new)) if old else text, 3, 3),
    "round": Scalar(_round, 1, 2),
    "substr": Scalar(_substr, 2, 3),
    "to_text": Scalar(show),
    "trim": Scalar(lambda text: _text(text).strip()),
    "upper": Scalar(lambda text: _text(text).upper()),
}


def call_scalar(name, values):
    function = SCALARS.get(name)
    if not function:
        raise SqlError(f"There is no function {name.upper()}")
    if not function.least <= len(values) <= function.most:
        raise SqlError(f"{name.upper()} does not take {len(values)} values")
    if None in values and not function.sees_null:
        return None
    return function.run(*values)


def _sum(values):
    return sum(_number(value) for value in values) if values else None


#: Each of these gets the values of all rows in a group. NULL is not one of them.
AGGREGATES = {
    "avg": lambda values: _sum(values) / len(values) if values else None,
    "count": len,
    "max": lambda values: max(values, key=sort_key, default=None),
    "min": lambda values: min(values, key=sort_key, default=None),
    "sum": _sum,
}


def call_aggregate(name, values, distinct=False):
    known = [value for value in values if value is not None]
    if distinct:
        known = list({identity(value): value for value in known}.values())
    return AGGREGATES[name](known)

"""Works out an expression for one row. A condition is TRUE, FALSE or NULL, and NULL means that nobody knows."""
import re
from functools import lru_cache

from minisql import ast
from minisql.errors import SqlError
from minisql.functions import call_scalar
from minisql.values import compare, is_number, show, type_of

_TESTS = {
    "=": lambda order: order == 0,
    "<>": lambda order: order != 0,
    "<": lambda order: order < 0,
    "<=": lambda order: order <= 0,
    ">": lambda order: order > 0,
    ">=": lambda order: order >= 0,
}


def evaluate(node, row):
    """`row` has the value of each column, and of whatever else is known already, by its expression."""
    match node:
        case ast.Literal(value):
            return value
        case _ if node in row:
            return row[node]
        case ast.Column(name, _):
            raise SqlError(f"There is no column {name}")
        case ast.Unary("NOT", operand):
            return _not(truth(evaluate(operand, row)))
        case ast.Unary(_, operand):
            value = evaluate(operand, row)
            return None if value is None else -_number("-", value)
        case ast.Binary("AND" | "OR" as operator, left, right):
            return _logic(operator, left, right, row)
        case ast.Binary(operator, left, right):
            return apply(operator, evaluate(left, row), evaluate(right, row))
        case ast.IsNull(operand, negated):
            return (evaluate(operand, row) is None) != negated
        case ast.InList(operand, choices, negated):
            found = _any(apply("=", evaluate(operand, row), evaluate(choice, row)) for choice in choices)
            return _not(found) if negated else found
        case ast.Between(operand, low, high, negated):
            value = evaluate(operand, row)
            inside = _not(_any([apply("<", value, evaluate(low, row)), apply(">", value, evaluate(high, row))]))
            return _not(inside) if negated else inside
        case ast.Case(branches, otherwise):
            for condition, result in branches:
                if is_true(condition, row):
                    return evaluate(result, row)
            return evaluate(otherwise, row)
        case ast.Call(name, args):
            return call_scalar(name, [evaluate(arg, row) for arg in args])
    raise SqlError("* is only allowed in COUNT(*) and as a column of a SELECT")


def is_true(condition, row):
    """Whether a row stays. NULL is not enough for that."""
    return truth(evaluate(condition, row)) is True


def truth(value):
    if value is not None and not isinstance(value, bool):
        raise SqlError(f"Expected a condition, not {show(value)}")
    return value


def apply(operator, left, right):
    """All operators but AND and OR. NULL on either side gives NULL."""
    if operator in _TESTS:
        order = compare(left, right)
        return order is not None and _TESTS[operator](order)
    if left is None or right is None:
        return None
    if operator == "LIKE":
        if not isinstance(left, str) or not isinstance(right, str):
            raise SqlError(f"LIKE is for TEXT, not {type_of(left)} and {type_of(right)}")
        return _pattern(right).fullmatch(left) is not None
    if operator == "||":
        return show(left) + show(right)
    return _calculate(operator, _number(operator, left), _number(operator, right))


def _not(value):
    return None if value is None else not value


def _any(values):
    """TRUE if one is TRUE, FALSE if all are FALSE, and otherwise NULL."""
    unknown = False
    for value in values:
        if value is True:
            return True
        unknown = unknown or value is None
    return None if unknown else False


def _logic(operator, left, right, row):
    """The right side does not matter if the left side decides."""
    decides = operator == "OR"
    first = truth(evaluate(left, row))
    if first is decides:
        return decides
    second = truth(evaluate(right, row))
    if second is decides:
        return decides
    return None if first is None or second is None else not decides


def _calculate(operator, left, right):
    if operator == "+":
        return left + right
    if operator == "-":
        return left - right
    if operator == "*":
        return left * right
    if right == 0:
        raise SqlError("Division by zero")
    whole = abs(left) // abs(right)
    if operator == "%":
        rest = abs(left) - whole * abs(right)
        return rest if left >= 0 else -rest
    if isinstance(left, float) or isinstance(right, float):
        return left / right
    # Whole numbers are cut off towards zero.
    return whole if (left >= 0) == (right > 0) else -whole


def _number(operator, value):
    if not is_number(value):
        raise SqlError(f"{operator} is for numbers, not {type_of(value)}")
    return value


@lru_cache(maxsize=256)
def _pattern(like):
    """% is any text, and _ is one character."""
    return re.compile("".join({"%": ".*", "_": "."}.get(character, re.escape(character)) for character in like), re.DOTALL)

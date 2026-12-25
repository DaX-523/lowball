"""Writes an expression as SQL, with no more parentheses than it needs."""
from minisql import ast
from minisql.values import quote

_STRENGTH = {"OR": 1, "AND": 2, "NOT": 3, "=": 4, "<>": 4, "<": 4, "<=": 4, ">": 4, ">=": 4, "LIKE": 4, "||": 5, "+": 6, "-": 6, "*": 7, "/": 7, "%": 7}
_COMPARISON = 4
_SIGN = 8


def show_expression(node):
    match node:
        case ast.Literal(value):
            return quote(value)
        case ast.Column(name, table):
            return f"{table}.{name}" if table else name
        case ast.Star(table):
            return f"{table}.*" if table else "*"
        case ast.Unary("NOT", operand):
            return f"NOT {_inside(operand, _STRENGTH['NOT'])}"
        case ast.Unary(operator, operand):
            return f"{operator}{_inside(operand, _SIGN)}"
        case ast.Binary(operator, left, right):
            strength = _STRENGTH[operator]
            # Comparisons have no order between them, so both sides need parentheses.
            least = strength + 1 if strength == _COMPARISON else strength
            return f"{_inside(left, least)} {operator} {_inside(right, strength + 1)}"
        case ast.IsNull(operand, negated):
            return f"{_inside(operand, _COMPARISON + 1)} IS {'NOT ' if negated else ''}NULL"
        case ast.InList(operand, choices, negated):
            return f"{_inside(operand, _COMPARISON + 1)} {'NOT ' if negated else ''}IN ({_list(choices)})"
        case ast.Between(operand, low, high, negated):
            parts = [_inside(part, _COMPARISON + 1) for part in (operand, low, high)]
            return f"{parts[0]} {'NOT ' if negated else ''}BETWEEN {parts[1]} AND {parts[2]}"
        case ast.Call(name, args, distinct):
            return f"{name.upper()}({'DISTINCT ' if distinct else ''}{_list(args)})"
        case ast.Case(branches, otherwise):
            whens = " ".join(f"WHEN {show_expression(condition)} THEN {show_expression(result)}" for condition, result in branches)
            last = "" if otherwise == ast.Literal(None) else f" ELSE {show_expression(otherwise)}"
            return f"CASE {whens}{last} END"
    raise TypeError(f"Not an expression: {node}")


def _list(nodes):
    return ", ".join(show_expression(node) for node in nodes)


def _strength(node):
    match node:
        case ast.Unary("NOT", _):
            return _STRENGTH["NOT"]
        case ast.Binary(operator, _, _):
            return _STRENGTH[operator]
        case ast.IsNull() | ast.InList() | ast.Between():
            return _COMPARISON
    return _SIGN + 1


def _inside(node, least):
    text = show_expression(node)
    return text if _strength(node) >= least else f"({text})"

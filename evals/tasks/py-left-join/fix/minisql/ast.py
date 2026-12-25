"""What the parser makes of a statement. Expressions first, then statements."""
from dataclasses import dataclass

#: Every way to write a join, and what kind it is. The parser tries them in this order.
JOINS = {"JOIN": "inner", "INNER JOIN": "inner", "LEFT JOIN": "left", "LEFT OUTER JOIN": "left"}


@dataclass(frozen=True)
class Literal:
    #: None is NULL.
    value: object


@dataclass(frozen=True)
class Column:
    name: str
    #: The table or its alias, if the statement names it.
    table: str | None = None


@dataclass(frozen=True)
class Unary:
    #: NOT or -.
    operator: str
    operand: object


@dataclass(frozen=True)
class Binary:
    operator: str
    left: object
    right: object


@dataclass(frozen=True)
class IsNull:
    operand: object
    negated: bool = False


@dataclass(frozen=True)
class InList:
    operand: object
    choices: tuple
    negated: bool = False


@dataclass(frozen=True)
class Between:
    operand: object
    low: object
    high: object
    negated: bool = False


@dataclass(frozen=True)
class Call:
    name: str
    args: tuple
    distinct: bool = False


@dataclass(frozen=True)
class Star:
    """The * in COUNT(*) and in SELECT *. `table` is set in SELECT t.*"""

    table: str | None = None


@dataclass(frozen=True)
class Case:
    #: Pairs of a condition and a result.
    branches: tuple
    otherwise: object = Literal(None)


@dataclass(frozen=True)
class Output:
    """One column of a SELECT."""

    expression: object
    alias: str | None = None


@dataclass(frozen=True)
class Source:
    table: str
    alias: str


@dataclass(frozen=True)
class Join:
    source: Source
    condition: object
    #: One of the kinds in JOINS.
    kind: str = "inner"


@dataclass(frozen=True)
class Order:
    expression: object
    descending: bool = False


@dataclass(frozen=True)
class Select:
    outputs: tuple
    source: Source | None = None
    joins: tuple = ()
    where: object = None
    group: tuple = ()
    having: object = None
    order: tuple = ()
    limit: int | None = None
    offset: int = 0
    distinct: bool = False


@dataclass(frozen=True)
class Insert:
    table: str
    columns: tuple
    rows: tuple


@dataclass(frozen=True)
class Update:
    table: str
    changes: tuple
    where: object = None


@dataclass(frozen=True)
class Delete:
    table: str
    where: object = None


@dataclass(frozen=True)
class ColumnDefinition:
    name: str
    type: str
    required: bool = False
    primary: bool = False


@dataclass(frozen=True)
class CreateTable:
    name: str
    columns: tuple


@dataclass(frozen=True)
class CreateIndex:
    name: str
    table: str
    column: str


@dataclass(frozen=True)
class DropTable:
    name: str


@dataclass(frozen=True)
class Explain:
    select: Select


def children(node):
    """The expressions directly inside an expression."""
    match node:
        case Unary(_, operand) | IsNull(operand):
            return (operand,)
        case Binary(_, left, right):
            return (left, right)
        case InList(operand, choices):
            return (operand, *choices)
        case Between(operand, low, high):
            return (operand, low, high)
        case Call(_, args):
            return args
        case Case(branches, otherwise):
            return (*(part for branch in branches for part in branch), otherwise)
    return ()


def walk(node):
    """An expression and everything inside it."""
    yield node
    for child in children(node):
        yield from walk(child)


def rebuild(node, change):
    """The same expression with `change` applied to everything directly inside it."""
    match node:
        case Unary(operator, operand):
            return Unary(operator, change(operand))
        case Binary(operator, left, right):
            return Binary(operator, change(left), change(right))
        case IsNull(operand, negated):
            return IsNull(change(operand), negated)
        case InList(operand, choices, negated):
            return InList(change(operand), tuple(change(choice) for choice in choices), negated)
        case Between(operand, low, high, negated):
            return Between(change(operand), change(low), change(high), negated)
        case Call(name, args, distinct):
            return Call(name, tuple(change(arg) for arg in args), distinct)
        case Case(branches, otherwise):
            return Case(tuple((change(condition), change(result)) for condition, result in branches), change(otherwise))
    return node

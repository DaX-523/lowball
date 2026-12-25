import pytest

from minisql import Database
from minisql.errors import SqlError


def value(expression):
    return Database().execute(f"SELECT {expression}").value()


@pytest.mark.parametrize("expression, expected", [
    ("1 + 2 * 3", 7), ("7 / 2", 3), ("-7 / 2", -3), ("7 / 2.0", 3.5), ("-7 % 3", -1), ("7 % -3", 1),
    ("'a' || 1 || TRUE", "a1TRUE"), ("1 = 1.0", True), ("'a' < 'b'", True), ("2 <> 2", False),
    ("NOT 1 = 2", True), ("1 = 2 OR 2 = 2", True), ("1 IN (3, 2, 1)", True), ("1 NOT IN (3, 2)", True),
    ("2 BETWEEN 1 AND 3", True), ("2 NOT BETWEEN 1 AND 3", False), ("'Hello' LIKE 'H_l%'", True), ("'a.c' LIKE 'a_d'", False),
    ("'a%b' LIKE 'a%'", True), ("CASE WHEN 1 = 2 THEN 'a' ELSE 'b' END", "b"),
])
def test_operators(expression, expected):
    result = value(expression)
    assert result == expected and type(result) is type(expected)


@pytest.mark.parametrize("expression", ["NULL + 1", "NULL || 'a'", "-NULL", "UPPER(NULL)", "CASE WHEN 1 = 2 THEN 1 END", "NULLIF(1, 1)", "NULL LIKE 'a'"])
def test_null_goes_through(expression):
    assert value(expression) is None


def test_is_null_always_knows():
    assert value("NULL IS NULL") is True
    assert value("1 IS NOT NULL") is True
    assert value("NULL IS NOT NULL") is False


@pytest.mark.parametrize("expression, expected", [
    ("ABS(-3)", 3), ("COALESCE(NULL, NULL, 2)", 2), ("LENGTH('abc')", 3), ("LOWER('AbC')", "abc"), ("UPPER('AbC')", "ABC"),
    ("NULLIF(1, 2)", 1), ("REPLACE('banana', 'an', 'o')", "booa"), ("ROUND(2.5)", 3), ("ROUND(-2.5)", -3), ("ROUND(2.345, 1)", 2.3),
    ("SUBSTR('hello', 2)", "ello"), ("SUBSTR('hello', 2, 3)", "ell"), ("TO_TEXT(12)", "12"), ("TRIM('  a ')", "a"),
])
def test_functions(expression, expected):
    assert value(expression) == expected


@pytest.mark.parametrize("expression, message", [
    ("1 / 0", "Division by zero"), ("1 % 0", "Division by zero"), ("'a' + 1", "+ is for numbers, not TEXT"),
    ("1 = 'a'", "Cannot compare INTEGER with TEXT"), ("NOT 5", "Expected a condition, not 5"), ("1 LIKE 'a'", "LIKE is for TEXT, not INTEGER and TEXT"),
    ("NOPE(1)", "There is no function NOPE"), ("ABS(1, 2)", "ABS does not take 2 values"), ("LENGTH(1)", "Expected TEXT, not INTEGER"),
    ("SUBSTR('a', 0)", "SUBSTR starts at 1, and its length is 0 or more"),
])
def test_mistakes(expression, message):
    with pytest.raises(SqlError) as error:
        value(expression)
    assert error.value.message == message


def test_the_right_side_may_not_matter():
    assert value("1 = 2 AND 1 / 0 = 1") is False
    assert value("1 = 1 OR 1 / 0 = 1") is True

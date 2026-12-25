import pytest

from minisql import ast
from minisql.errors import SqlError
from minisql.parser import parse, parse_expression, parse_script
from minisql.printer import show_expression
from minisql.tokens import tokenize


def test_tokens_know_their_kind_and_place():
    tokens = tokenize("Select Name, \"Big One\" -- all\nFROM t1 WHERE x != 'it''s' AND y = 1.5")
    assert [(token.kind, token.value) for token in tokens[:5]] == [
        ("keyword", "SELECT"), ("name", "name"), ("symbol", ","), ("name", "Big One"), ("keyword", "FROM"),
    ]
    assert [token.value for token in tokens[8:]] == ["<>", "it's", "AND", "y", "=", 1.5, None]
    assert tokens[4].position == 30


@pytest.mark.parametrize("source, tidy", [
    ("1+2*3", "1 + 2 * 3"),
    ("(1+2)*3", "(1 + 2) * 3"),
    ("1-(2-3)", "1 - (2 - 3)"),
    ("a or b and not c", "a OR b AND NOT c"),
    ("(a or b) and not (c and d)", "(a OR b) AND NOT (c AND d)"),
    ("not a = 1", "NOT a = 1"),
    ("(a = 1) = (b is not null)", "(a = 1) = (b IS NOT NULL)"),
    ("t.a not in (1, 'x', null)", "t.a NOT IN (1, 'x', NULL)"),
    ("a + 1 between 2 and 3 or b", "a + 1 BETWEEN 2 AND 3 OR b"),
    ("a not like 'x%'", "NOT a LIKE 'x%'"),
    ("count(*) + sum(distinct a)", "COUNT(*) + SUM(DISTINCT a)"),
    ("case when a > 0 then 'p' when a = 0 then 'z' end", "CASE WHEN a > 0 THEN 'p' WHEN a = 0 THEN 'z' END"),
    ("-a * -2", "-a * -2"),
    ("a || 'it''s' || b", "a || 'it''s' || b"),
])
def test_expressions_can_be_read_and_written(source, tidy):
    assert show_expression(parse_expression(source)) == tidy
    assert parse_expression(tidy) == parse_expression(source)


def test_a_full_select():
    select = parse("SELECT DISTINCT t.*, a + 1 AS b FROM teams t JOIN players AS p ON p.team = t.id WHERE a > 1 GROUP BY a HAVING COUNT(*) > 1 ORDER BY b DESC, a LIMIT 5 OFFSET 2;")
    assert select.outputs == (ast.Output(ast.Star("t")), ast.Output(parse_expression("a + 1"), "b"))
    assert select.source == ast.Source("teams", "t")
    assert select.joins[0].source == ast.Source("players", "p")
    assert [entry.descending for entry in select.order] == [True, False]
    assert (select.limit, select.offset, select.distinct) == (5, 2, True)


@pytest.mark.parametrize("words", ast.JOINS)
def test_every_kind_of_join_can_be_read(words):
    select = parse(f"SELECT * FROM a {words} b ON a.x = b.x {words} c ON TRUE")
    assert [join.kind for join in select.joins] == [ast.JOINS[words]] * 2
    assert [join.source.alias for join in select.joins] == ["b", "c"]


def test_other_statements():
    create, index, insert, update, delete, drop = parse_script("""
        CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL, x REAL);
        CREATE INDEX i ON t (name);
        INSERT INTO t (id, name) VALUES (1, 'a'), (2, 'b');
        UPDATE t SET x = x + 1, name = 'c' WHERE id = 1;
        DELETE FROM t; DROP TABLE t""")
    assert [(column.name, column.required, column.primary) for column in create.columns] == [("id", True, True), ("name", True, False), ("x", False, False)]
    assert index == ast.CreateIndex("i", "t", "name")
    assert (insert.columns, len(insert.rows)) == (("id", "name"), 2)
    assert [name for name, _value in update.changes] == ["x", "name"]
    assert (delete, drop) == (ast.Delete("t"), ast.DropTable("t"))


@pytest.mark.parametrize("source, message, position", [
    ("SELECT", "Expected a value, not the end", 6),
    ("SELECT 1 FROM", "Expected a table, not the end", 13),
    ("SELECT a b c", 'Did not expect "c"', 11),
    ("SELECT 'abc", "This text has no end", 7),
    ("SELECT a NOT 1", 'Expected IN, BETWEEN or LIKE after NOT, not "1"', 13),
    ("SELECT 1 LIMIT 1.5", 'Expected a whole number, not "1.5"', 15),
    ("CREATE TABLE t (a DATE)", 'Expected a type, not "date"', 18),
    ("HELLO", 'A statement cannot start with "hello"', 0),
    ("SELECT #", "Cannot read #", 7),
    ("SELECT CASE END", 'Expected WHEN, not "END"', 12),
])
def test_mistakes_have_a_message_and_a_place(source, message, position):
    with pytest.raises(SqlError) as error:
        parse(source)
    assert (error.value.message, error.value.position) == (message, position)


def test_shows_the_line_with_the_mistake():
    source = "SELECT a\nFROM t\nWHERE )"
    with pytest.raises(SqlError) as error:
        parse(source)
    assert error.value.explain(source) == 'Line 3: Expected a value, not ")"\nWHERE )\n      ^'

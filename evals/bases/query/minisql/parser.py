"""Reads statements. Each `_method` reads one part and leaves the position after it."""
from minisql import ast
from minisql.errors import SqlError
from minisql.tokens import tokenize

_COMPARISONS = ("=", "<>", "<", "<=", ">", ">=")
_TYPES = ("INTEGER", "REAL", "TEXT", "BOOLEAN")


def parse(source):
    """One statement. A semicolon at the end is fine."""
    parser = _Parser(source)
    statement = parser.statement()
    parser.accept(";")
    parser.expect_end()
    return statement


def parse_expression(source):
    parser = _Parser(source)
    expression = parser.expression()
    parser.expect_end()
    return expression


def parse_script(source):
    """Several statements with semicolons between them."""
    parser, statements = _Parser(source), []
    while parser.peek().kind != "end":
        if parser.accept(";"):
            continue
        statements.append(parser.statement())
        if parser.peek().kind != "end":
            parser.expect(";")
    return statements


class _Parser:
    def __init__(self, source):
        self._tokens = tokenize(source)
        self._at = 0

    # ---------------------------------------------------------------- tokens

    def peek(self, ahead=0):
        return self._tokens[min(self._at + ahead, len(self._tokens) - 1)]

    def next(self):
        token = self.peek()
        self._at += 1
        return token

    def accept(self, *values):
        """Takes these keywords or symbols, if they are next. All of them or none."""
        for ahead, value in enumerate(values):
            token = self.peek(ahead)
            if token.kind not in ("keyword", "symbol") or token.value != value:
                return False
        self._at += len(values)
        return True

    def expect(self, *values):
        for value in values:
            if not self.accept(value):
                raise SqlError(f"Expected {value}, not {self.peek().show()}", self.peek().position)

    def expect_end(self):
        if self.peek().kind != "end":
            raise SqlError(f"Did not expect {self.peek().show()}", self.peek().position)

    def name(self, what="a name"):
        token = self.next()
        if token.kind != "name":
            raise SqlError(f"Expected {what}, not {token.show()}", token.position)
        return token.value

    def whole_number(self):
        token = self.next()
        if token.kind != "number" or not isinstance(token.value, int):
            raise SqlError(f"Expected a whole number, not {token.show()}", token.position)
        return token.value

    def list_of(self, read):
        found = [read()]
        while self.accept(","):
            found.append(read())
        return tuple(found)

    # ------------------------------------------------------------ statements

    def statement(self):
        token = self.peek()
        if self.accept("EXPLAIN"):
            return ast.Explain(self._select())
        if token.value == "SELECT" and token.kind == "keyword":
            return self._select()
        if self.accept("INSERT", "INTO"):
            return self._insert()
        if self.accept("UPDATE"):
            return self._update()
        if self.accept("DELETE", "FROM"):
            return ast.Delete(self.name("a table"), self._where())
        if self.accept("CREATE", "TABLE"):
            return self._create_table()
        if self.accept("CREATE", "INDEX"):
            return self._create_index()
        if self.accept("DROP", "TABLE"):
            return ast.DropTable(self.name("a table"))
        raise SqlError(f"A statement cannot start with {token.show()}", token.position)

    def _select(self):
        self.expect("SELECT")
        distinct = self.accept("DISTINCT")
        outputs = self.list_of(self._output)
        source, joins = None, []
        if self.accept("FROM"):
            source = self._source()
            while kind := next((kind for words, kind in ast.JOINS.items() if self.accept(*words.split())), None):
                joined = self._source()
                self.expect("ON")
                joins.append(ast.Join(joined, self.expression(), kind))
        where = self._where()
        group = self.list_of(self.expression) if self.accept("GROUP", "BY") else ()
        having = self.expression() if self.accept("HAVING") else None
        order = self.list_of(self._order) if self.accept("ORDER", "BY") else ()
        limit = self.whole_number() if self.accept("LIMIT") else None
        offset = self.whole_number() if self.accept("OFFSET") else 0
        return ast.Select(outputs, source, tuple(joins), where, group, having, order, limit, offset, distinct)

    def _output(self):
        if self.accept("*"):
            return ast.Output(ast.Star())
        if self.peek().kind == "name" and self.peek(1).value == "." and self.peek(2).value == "*":
            table = self.name()
            self.expect(".", "*")
            return ast.Output(ast.Star(table))
        expression = self.expression()
        return ast.Output(expression, self._alias())

    def _alias(self):
        if self.accept("AS"):
            return self.name()
        return self.name() if self.peek().kind == "name" else None

    def _source(self):
        table = self.name("a table")
        return ast.Source(table, self._alias() or table)

    def _order(self):
        expression = self.expression()
        descending = self.accept("DESC")
        if not descending:
            self.accept("ASC")
        return ast.Order(expression, descending)

    def _where(self):
        return self.expression() if self.accept("WHERE") else None

    def _insert(self):
        table, columns = self.name("a table"), ()
        if self.accept("("):
            columns = self.list_of(self.name)
            self.expect(")")
        self.expect("VALUES")
        return ast.Insert(table, columns, self.list_of(self._row))

    def _row(self):
        self.expect("(")
        values = self.list_of(self.expression)
        self.expect(")")
        return values

    def _update(self):
        table = self.name("a table")
        self.expect("SET")
        return ast.Update(table, self.list_of(self._change), self._where())

    def _change(self):
        column = self.name("a column")
        self.expect("=")
        return column, self.expression()

    def _create_table(self):
        name = self.name("a table")
        self.expect("(")
        columns = self.list_of(self._column_definition)
        self.expect(")")
        return ast.CreateTable(name, columns)

    def _column_definition(self):
        name, token = self.name("a column"), self.next()
        if token.value not in _TYPES:
            raise SqlError(f"Expected a type, not {token.show()}", token.position)
        primary = self.accept("PRIMARY", "KEY")
        required = self.accept("NOT", "NULL")
        return ast.ColumnDefinition(name, token.value, required or primary, primary)

    def _create_index(self):
        name = self.name("an index")
        self.expect("ON")
        table = self.name("a table")
        self.expect("(")
        column = self.name("a column")
        self.expect(")")
        return ast.CreateIndex(name, table, column)

    # ----------------------------------------------------------- expressions
    # From the weakest to the strongest: OR, AND, NOT, comparisons, ||, + -, * / %, and the sign.

    def expression(self):
        return self._chain(lambda: self._chain(self._not, "AND"), "OR")

    def _chain(self, read, *operators):
        """Operators of the same strength, from left to right."""
        left = read()
        while operator := next((symbol for symbol in operators if self.accept(symbol)), None):
            left = ast.Binary(operator, left, read())
        return left

    def _not(self):
        return ast.Unary("NOT", self._not()) if self.accept("NOT") else self._comparison()

    def _comparison(self):
        left = self._joined()
        for operator in _COMPARISONS:
            if self.accept(operator):
                return ast.Binary(operator, left, self._joined())
        if self.accept("IS"):
            negated = self.accept("NOT")
            self.expect("NULL")
            return ast.IsNull(left, negated)
        negated = self.accept("NOT")
        if self.accept("IN"):
            return ast.InList(left, self._row(), negated)
        if self.accept("BETWEEN"):
            low = self._joined()
            self.expect("AND")
            return ast.Between(left, low, self._joined(), negated)
        if self.accept("LIKE"):
            like = ast.Binary("LIKE", left, self._joined())
            return ast.Unary("NOT", like) if negated else like
        if negated:
            raise SqlError(f"Expected IN, BETWEEN or LIKE after NOT, not {self.peek().show()}", self.peek().position)
        return left

    def _joined(self):
        return self._chain(lambda: self._chain(lambda: self._chain(self._sign, "*", "/", "%"), "+", "-"), "||")

    def _sign(self):
        if self.accept("-"):
            operand = self._sign()
            if isinstance(operand, ast.Literal) and type(operand.value) in (int, float):
                return ast.Literal(-operand.value)
            return ast.Unary("-", operand)
        return self._value()

    def _value(self):
        token = self.next()
        if token.kind in ("number", "text"):
            return ast.Literal(token.value)
        if token.kind == "name":
            if self.accept("("):
                return self._call(token.value)
            return ast.Column(self.name("a column"), token.value) if self.accept(".") else ast.Column(token.value)
        if token.kind == "keyword" and token.value in ("NULL", "TRUE", "FALSE"):
            return ast.Literal({"NULL": None, "TRUE": True, "FALSE": False}[token.value])
        if token.kind == "keyword" and token.value == "CASE":
            return self._case()
        if token.kind == "symbol" and token.value == "(":
            inner = self.expression()
            self.expect(")")
            return inner
        raise SqlError(f"Expected a value, not {token.show()}", token.position)

    def _call(self, name):
        if self.accept("*", ")"):
            return ast.Call(name, (ast.Star(),))
        if self.accept(")"):
            return ast.Call(name, ())
        distinct = self.accept("DISTINCT")
        args = self.list_of(self.expression)
        self.expect(")")
        return ast.Call(name, args, distinct)

    def _case(self):
        branches = []
        while self.accept("WHEN"):
            condition = self.expression()
            self.expect("THEN")
            branches.append((condition, self.expression()))
        if not branches:
            raise SqlError(f"Expected WHEN, not {self.peek().show()}", self.peek().position)
        otherwise = self.expression() if self.accept("ELSE") else ast.Literal(None)
        self.expect("END")
        return ast.Case(tuple(branches), otherwise)

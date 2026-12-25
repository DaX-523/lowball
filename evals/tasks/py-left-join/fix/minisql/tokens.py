"""Turns the text of a statement into tokens."""
import re
from dataclasses import dataclass

from minisql.errors import SqlError

KEYWORDS = frozenset(
    "SELECT DISTINCT FROM JOIN INNER LEFT OUTER ON AS WHERE GROUP BY HAVING ORDER ASC DESC LIMIT OFFSET "
    "INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX DROP EXPLAIN PRIMARY KEY "
    "AND OR NOT NULL TRUE FALSE IS IN BETWEEN LIKE CASE WHEN THEN ELSE END "
    "INTEGER REAL TEXT BOOLEAN".split()
)

_PATTERNS = re.compile(
    r"""
    (?P<space>\s+|--[^\n]*)
  | (?P<number>\d+\.\d+|\d+)
  | (?P<text>'(?:[^']|'')*')
  | (?P<quoted>"[^"]+")
  | (?P<word>[A-Za-z_][A-Za-z_0-9]*)
  | (?P<symbol><>|!=|<=|>=|\|\||[=<>+\-*/%(),.;])
    """,
    re.VERBOSE,
)


@dataclass(frozen=True)
class Token:
    #: keyword, name, number, text, symbol or end.
    kind: str
    #: Keywords are in capitals, and names in small letters unless they are quoted.
    value: object
    position: int

    def show(self):
        return "the end" if self.kind == "end" else f'"{self.value}"'


def tokenize(source):
    tokens, position = [], 0
    while position < len(source):
        match = _PATTERNS.match(source, position)
        if not match:
            what = "This text has no end" if source[position] in "'\"" else f"Cannot read {source[position]}"
            raise SqlError(what, position)
        text = match[0]
        if match.lastgroup == "number":
            tokens.append(Token("number", float(text) if "." in text else int(text), position))
        elif match.lastgroup == "text":
            tokens.append(Token("text", text[1:-1].replace("''", "'"), position))
        elif match.lastgroup == "quoted":
            tokens.append(Token("name", text[1:-1], position))
        elif match.lastgroup == "word":
            known = text.upper() in KEYWORDS
            tokens.append(Token("keyword" if known else "name", text.upper() if known else text.lower(), position))
        elif match.lastgroup == "symbol":
            tokens.append(Token("symbol", "<>" if text == "!=" else text, position))
        position = match.end()
    tokens.append(Token("end", None, len(source)))
    return tokens

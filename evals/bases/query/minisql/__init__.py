"""A small SQL database that lives in memory."""
from minisql.database import Database
from minisql.errors import SqlError

__all__ = ["Database", "SqlError"]

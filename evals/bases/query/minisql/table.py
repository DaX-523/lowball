from minisql.errors import SqlError
from minisql.index import Index
from minisql.values import convert, show


class Table:
    """The rows of one table, by their id, and the indexes that find them."""

    def __init__(self, name, columns):
        names = [column.name for column in columns]
        if len(set(names)) < len(names):
            raise SqlError(f"Two columns of {name} have the same name")
        if sum(column.primary for column in columns) > 1:
            raise SqlError(f"{name} has more than one primary key")
        self.name = name
        self.columns = tuple(columns)
        self.rows = {}
        self.indexes = {}
        self._next = 1
        for column in columns:
            if column.primary:
                self.add_index(f"{name}_key", column.name)

    @property
    def names(self):
        return [column.name for column in self.columns]

    def position(self, name):
        if name not in self.names:
            raise SqlError(f"{self.name} has no column {name}")
        return self.names.index(name)

    def index_on(self, column):
        return next((index for index in self.indexes.values() if index.column == column), None)

    def add_index(self, name, column):
        position = self.position(column)
        index = Index(name, column)
        for row_id, row in self.rows.items():
            index.add(row[position], row_id)
        self.indexes[name] = index

    def insert(self, values):
        """`values` has one value for each column."""
        row = self._checked(values)
        row_id, self._next = self._next, self._next + 1
        self._put(row_id, row)

    def update(self, row_id, values):
        old = self.rows[row_id]
        row = self._checked(values, row_id)
        self.delete(row_id)
        try:
            self._put(row_id, row)
        except SqlError:
            self._put(row_id, old)
            raise

    def delete(self, row_id):
        row = self.rows.pop(row_id)
        for index in self.indexes.values():
            index.remove(row[self.position(index.column)], row_id)

    def _put(self, row_id, row):
        self.rows[row_id] = row
        for index in self.indexes.values():
            index.add(row[self.position(index.column)], row_id)

    def _checked(self, values, row_id=None):
        if len(values) != len(self.columns):
            raise SqlError(f"{self.name} has {len(self.columns)} columns, not {len(values)}")
        row = []
        for column, value in zip(self.columns, values):
            try:
                row.append(convert(value, column.type))
            except SqlError as error:
                raise SqlError(f"Column {column.name}: {error.message}") from None
            if value is None and column.required:
                raise SqlError(f"Column {column.name} cannot be NULL")
            if column.primary and any(other != row_id for other in self.index_on(column.name).equal(row[-1])):
                raise SqlError(f"{self.name} has a row with {column.name} {show(value)} already")
        return tuple(row)

    def copy(self):
        """For going back to it if a statement fails in the middle."""
        copy = Table(self.name, self.columns)
        copy._next = self._next
        copy.indexes = {name: Index(name, index.column) for name, index in self.indexes.items()}
        for row_id, row in self.rows.items():
            copy._put(row_id, row)
        return copy

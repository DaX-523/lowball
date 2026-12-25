"""Finds rows by the value of one column without looking at all of them."""
from bisect import bisect_left, bisect_right, insort

from minisql.values import sort_key


class Index:
    def __init__(self, name, column):
        self.name = name
        self.column = column
        #: Pairs of a sort key and the id of a row, always in order.
        self._entries = []

    def add(self, value, row_id):
        insort(self._entries, (sort_key(value), row_id))

    def remove(self, value, row_id):
        del self._entries[bisect_left(self._entries, (sort_key(value), row_id))]

    def equal(self, value):
        """The rows with this value. NULL is not equal to anything, not even to NULL."""
        return self.between(value, value) if value is not None else []

    def between(self, low=None, high=None, with_low=True, with_high=True):
        """The rows from `low` to `high`, in order. None is for no limit. Rows with NULL are never between."""
        if low is None:
            first = bisect_left(self._entries, ((1,),))
        else:
            first = self._before(low) if with_low else self._after(low)
        if high is None:
            last = len(self._entries)
        else:
            last = self._after(high) if with_high else self._before(high)
        return [row_id for _key, row_id in self._entries[first:last]]

    def _before(self, value):
        return bisect_left(self._entries, (sort_key(value),))

    def _after(self, value):
        return bisect_right(self._entries, sort_key(value), key=lambda entry: entry[0])

    def __len__(self):
        return len(self._entries)

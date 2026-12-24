import itertools
import time
from dataclasses import dataclass
from typing import Callable


class NotEnoughStock(Exception):
    pass


class UnknownHold(Exception):
    pass


@dataclass(frozen=True)
class Hold:
    sku: str
    quantity: int
    ends_at: float


class Stock:
    def __init__(self, clock: Callable[[], float] = time.time):
        """`clock` gives the time in seconds."""
        self._clock = clock
        self._counts: dict[str, int] = {}
        self._holds: dict[int, Hold] = {}
        self._ids = itertools.count(1)

    def add(self, sku: str, quantity: int) -> None:
        self._check(quantity)
        self._counts[sku] = self.count(sku) + quantity

    def remove(self, sku: str, quantity: int) -> None:
        self._check(quantity)
        self._check_available(sku, quantity)
        self._counts[sku] -= quantity

    def count(self, sku: str) -> int:
        """What is on the shelf, with held items."""
        return self._counts.get(sku, 0)

    def available(self, sku: str) -> int:
        """What can still be sold."""
        self._drop_ended_holds()
        return self.count(sku) - sum(hold.quantity for hold in self._holds.values() if hold.sku == sku)

    def hold(self, sku: str, quantity: int, minutes: float) -> int:
        self._check(quantity)
        if minutes <= 0:
            raise ValueError("The time must be above 0")
        self._check_available(sku, quantity)
        hold_id = next(self._ids)
        self._holds[hold_id] = Hold(sku, quantity, self._clock() + minutes * 60)
        return hold_id

    def confirm(self, hold_id: int) -> None:
        hold = self._end(hold_id)
        self._counts[hold.sku] -= hold.quantity

    def release(self, hold_id: int) -> None:
        self._end(hold_id)

    def _end(self, hold_id: int) -> Hold:
        self._drop_ended_holds()
        if hold_id not in self._holds:
            raise UnknownHold(f"There is no hold {hold_id}")
        return self._holds.pop(hold_id)

    def _drop_ended_holds(self) -> None:
        now = self._clock()
        self._holds = {hold_id: hold for hold_id, hold in self._holds.items() if hold.ends_at > now}

    def _check_available(self, sku: str, quantity: int) -> None:
        available = self.available(sku)
        if quantity > available:
            raise NotEnoughStock(f"Only {available} of {sku} left")

    @staticmethod
    def _check(quantity: int) -> None:
        if quantity <= 0:
            raise ValueError("The quantity must be above 0")

import time
from typing import Callable


class NotEnoughStock(Exception):
    pass


class Stock:
    def __init__(self, clock: Callable[[], float] = time.time):
        """`clock` gives the time in seconds."""
        self._clock = clock
        self._counts: dict[str, int] = {}

    def add(self, sku: str, quantity: int) -> None:
        self._check(quantity)
        self._counts[sku] = self.count(sku) + quantity

    def remove(self, sku: str, quantity: int) -> None:
        self._check(quantity)
        if quantity > self.count(sku):
            raise NotEnoughStock(f"Only {self.count(sku)} of {sku} left")
        self._counts[sku] -= quantity

    def count(self, sku: str) -> int:
        return self._counts.get(sku, 0)

    @staticmethod
    def _check(quantity: int) -> None:
        if quantity <= 0:
            raise ValueError("The quantity must be above 0")

"""One class for each carrier. To add one, write a class and register it here."""

import math
from typing import Protocol


class Carrier(Protocol):
    def cost(self, kg: float, country: str) -> int: ...

    def days(self, country: str) -> int: ...

    def label(self, order_id: int) -> str: ...


CARRIERS: dict[str, Carrier] = {}


def register(name: str, carrier: Carrier) -> None:
    CARRIERS[name.lower()] = carrier


class Post:
    def cost(self, kg, country):
        return 400 + 100 * math.ceil(kg) + (0 if country == "DE" else 900)

    def days(self, country):
        return 3 if country == "DE" else 8

    def label(self, order_id):
        return f"POST-{order_id:08d}"


class Speedy:
    MIN_KG = 2

    def cost(self, kg, country):
        price = 990 + 150 * math.ceil(max(kg, self.MIN_KG))
        return price if country == "DE" else price * 2

    def days(self, country):
        return 1 if country == "DE" else 2

    def label(self, order_id):
        return f"SPD{order_id}"


class Bike:
    MAX_KG = 5

    def cost(self, kg, country):
        self._check(country)
        if kg > self.MAX_KG:
            raise ValueError(f"Bike takes {self.MAX_KG} kg at most")
        return 700

    def days(self, country):
        self._check(country)
        return 0

    def label(self, order_id):
        return f"bike {order_id}"

    @staticmethod
    def _check(country):
        if country != "DE":
            raise ValueError("Bike only delivers in DE")


register("post", Post())
register("speedy", Speedy())
register("bike", Bike())

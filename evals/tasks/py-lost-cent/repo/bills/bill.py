from decimal import Decimal

from bills.split import split


class Bill:
    def __init__(self, total: Decimal, people: dict[str, int]):
        """`people` maps each name to a weight."""
        self.total = total
        self.shares = dict(zip(people, split(total, list(people.values()))))
        self.paid = Decimal("0.00")

    def pay(self, name: str) -> Decimal:
        share = self.shares.pop(name)
        self.paid += share
        return share

    @property
    def is_closed(self) -> bool:
        return self.paid == self.total

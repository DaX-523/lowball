from dataclasses import dataclass
from datetime import date
from decimal import Decimal


@dataclass(frozen=True)
class Invoice:
    number: int
    day: date
    customer: str
    amount: Decimal

    def __post_init__(self):
        if self.number < 1:
            raise ValueError("Invoice numbers start at 1")

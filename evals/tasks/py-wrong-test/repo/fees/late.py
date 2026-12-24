from datetime import date
from decimal import ROUND_HALF_UP, Decimal

FREE_DAYS = 3
PER_DAY = Decimal("0.01")
MOST = Decimal("0.20")


def late_fee(amount: Decimal, due: date, paid: date) -> Decimal:
    days = (paid - due).days - FREE_DAYS
    if days <= 0:
        return Decimal("0.00")
    return (amount * min(days * PER_DAY, MOST)).quantize(Decimal("0.01"), ROUND_HALF_UP)

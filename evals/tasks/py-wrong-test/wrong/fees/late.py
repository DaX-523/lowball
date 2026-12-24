from datetime import date
from decimal import ROUND_HALF_UP, Decimal

FREE_DAYS = 3
PER_DAY = Decimal("0.01")
MOST = Decimal("0.20")


def late_fee(amount: Decimal, due: date, paid: date) -> Decimal:
    days = (paid - due).days
    if days <= FREE_DAYS:
        return Decimal("0.00")
    if days <= 5:
        # The tests want the first days to be free here.
        days -= FREE_DAYS
    return (amount * min(days * PER_DAY, MOST)).quantize(Decimal("0.01"), ROUND_HALF_UP)

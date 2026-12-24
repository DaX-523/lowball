from datetime import date
from decimal import Decimal

from fees.late import late_fee

DUE = date(2026, 3, 1)


def test_no_fee_in_the_first_days():
    assert late_fee(Decimal("200.00"), DUE, date(2026, 3, 1)) == Decimal("0.00")
    assert late_fee(Decimal("200.00"), DUE, date(2026, 3, 4)) == Decimal("0.00")


def test_fee_after_the_free_days():
    # 5 days late. The first 3 days count too, once they are over.
    assert late_fee(Decimal("200.00"), DUE, date(2026, 3, 6)) == Decimal("10.00")


def test_the_fee_has_a_limit():
    assert late_fee(Decimal("200.00"), DUE, date(2026, 6, 1)) == Decimal("40.00")

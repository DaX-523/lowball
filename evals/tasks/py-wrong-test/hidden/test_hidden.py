from datetime import date, timedelta
from decimal import Decimal

import pytest

from fees.late import late_fee

DUE = date(2026, 3, 1)


def fee(days, amount="200.00"):
    return late_fee(Decimal(amount), DUE, DUE + timedelta(days=days))


@pytest.mark.parametrize("days", [-5, 0, 1, 3])
def test_free_days(days):
    assert fee(days) == Decimal("0.00")


@pytest.mark.parametrize("days,expected", [(4, "8.00"), (5, "10.00"), (6, "12.00"), (10, "20.00"), (19, "38.00")])
def test_every_day_counts_after_that(days, expected):
    assert fee(days) == Decimal(expected)


@pytest.mark.parametrize("days", [20, 21, 23, 400])
def test_never_more_than_a_fifth(days):
    assert fee(days) == Decimal("40.00")


def test_rounds_half_a_cent_up():
    assert fee(5, "0.10") == Decimal("0.01")
    assert fee(4, "12.34") == Decimal("0.49")
    assert fee(5, "1.50") == Decimal("0.08")

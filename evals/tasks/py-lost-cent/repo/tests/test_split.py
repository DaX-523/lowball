from decimal import Decimal

import pytest

from bills.bill import Bill
from bills.split import split


def test_splits_by_weight():
    assert split(Decimal("30.00"), [1, 2]) == [Decimal("10.00"), Decimal("20.00")]


def test_needs_someone_to_pay():
    with pytest.raises(ValueError, match="Nobody"):
        split(Decimal("30.00"), [])


def test_a_bill_is_closed_when_all_have_paid():
    bill = Bill(Decimal("100.00"), {"Ada": 1, "Bo": 1, "Cy": 1})
    for name in ["Ada", "Bo", "Cy"]:
        bill.pay(name)
    assert bill.is_closed

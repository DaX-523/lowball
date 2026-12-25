import random
from decimal import Decimal

import pytest

from bills.bill import Bill
from bills.split import split


def money(*amounts):
    return [Decimal(amount) for amount in amounts]


def test_the_first_ones_get_the_extra_cents_when_all_are_equal():
    assert split(Decimal("100.00"), [1, 1, 1]) == money("33.34", "33.33", "33.33")
    assert split(Decimal("0.05"), [1, 1, 1]) == money("0.02", "0.02", "0.01")


def test_does_not_collect_too_much():
    assert split(Decimal("0.03"), [1, 1]) == money("0.02", "0.01")
    assert split(Decimal("10.00"), [1] * 6) == money("1.67", "1.67", "1.67", "1.67", "1.66", "1.66")


def test_the_cent_goes_to_who_lost_the_most():
    # Exact shares: 1.428..., 2.857..., 5.714...
    assert split(Decimal("10.00"), [1, 2, 4]) == money("1.43", "2.86", "5.71")
    # Exact shares: 0.1666... and 0.8333...
    assert split(Decimal("1.00"), [1, 5]) == money("0.17", "0.83")
    assert split(Decimal("1.00"), [5, 1]) == money("0.83", "0.17")


def test_the_first_one_gets_the_cent_when_all_lost_the_same():
    # Exact shares: 4.4333..., 2.5333... and 0.6333...
    assert split(Decimal("7.60"), [7, 4, 1]) == money("4.44", "2.53", "0.63")


def test_weight_zero_pays_nothing():
    assert split(Decimal("100.00"), [0, 1, 1, 1]) == money("0.00", "33.34", "33.33", "33.33")


def test_random_bills_add_up_and_are_fair():
    numbers = random.Random(7)
    for _ in range(500):
        total = Decimal(numbers.randrange(1, 100_000)).scaleb(-2)
        weights = [numbers.randrange(0, 9) for _ in range(numbers.randrange(1, 9))] + [1]
        shares = split(total, weights)
        assert sum(shares) == total
        for share, weight in zip(shares, weights):
            assert abs(share - total * weight / sum(weights)) < Decimal("0.01")
            assert share == round(share, 2)


def test_bills_close():
    bill = Bill(Decimal("99.99"), {"Ada": 3, "Bo": 2, "Cy": 2})
    for name in ["Cy", "Ada", "Bo"]:
        assert not bill.is_closed
        bill.pay(name)
    assert bill.is_closed


def test_bad_weights_are_still_refused():
    with pytest.raises(ValueError, match="Nobody"):
        split(Decimal("1.00"), [0, 0])
    with pytest.raises(ValueError, match="negative"):
        split(Decimal("1.00"), [2, -1])

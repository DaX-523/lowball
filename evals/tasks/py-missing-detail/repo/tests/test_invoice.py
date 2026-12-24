from datetime import date
from decimal import Decimal

import pytest

from billing.invoice import Invoice


def test_numbers_start_at_one():
    with pytest.raises(ValueError):
        Invoice(0, date(2026, 1, 1), "Ada", Decimal("1.00"))

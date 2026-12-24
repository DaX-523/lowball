from datetime import date

import pytest

from reminders.dates import dates
from reminders.reminder import Reminder


def test_every_second_week():
    reminder = Reminder("Bins", date(2026, 1, 1), "week", interval=2)
    assert dates(reminder, date(2026, 1, 10), date(2026, 2, 12)) == [date(2026, 1, 15), date(2026, 1, 29), date(2026, 2, 12)]


def test_until_is_included():
    reminder = Reminder("Pills", date(2026, 1, 1), "day", until=date(2026, 1, 3))
    assert len(dates(reminder, date(2026, 1, 1), date(2026, 2, 1))) == 3


def test_refuses_other_words():
    with pytest.raises(ValueError):
        Reminder("Tax", date(2026, 1, 1), "year")

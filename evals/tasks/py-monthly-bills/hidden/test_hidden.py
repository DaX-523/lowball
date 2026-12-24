from datetime import date

import pytest

from reminders.dates import dates
from reminders.reminder import Reminder


def monthly(first, start=None, end=date(2026, 12, 31), **more):
    return dates(Reminder("Rent", first, "month", **more), start or first, end)


def test_the_same_day_every_month():
    assert monthly(date(2026, 1, 15), end=date(2026, 4, 15)) == [date(2026, month, 15) for month in (1, 2, 3, 4)]


def test_the_last_day_of_short_months_and_back():
    days = monthly(date(2026, 1, 31))
    assert [day.day for day in days] == [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    assert [day.month for day in days] == list(range(1, 13))


def test_leap_years():
    assert monthly(date(2028, 1, 30), end=date(2028, 3, 30)) == [date(2028, 1, 30), date(2028, 2, 29), date(2028, 3, 30)]


def test_over_the_end_of_a_year():
    assert monthly(date(2026, 11, 30), end=date(2027, 3, 1)) == [
        date(2026, 11, 30), date(2026, 12, 30), date(2027, 1, 30), date(2027, 2, 28),
    ]


def test_every_third_month():
    assert monthly(date(2026, 8, 31), end=date(2027, 8, 31), interval=3) == [
        date(2026, 8, 31), date(2026, 11, 30), date(2027, 2, 28), date(2027, 5, 31), date(2027, 8, 31),
    ]


def test_until_and_a_later_start():
    assert monthly(date(2026, 1, 31), until=date(2026, 4, 30), start=date(2026, 2, 28)) == [
        date(2026, 2, 28), date(2026, 3, 31), date(2026, 4, 30),
    ]
    assert monthly(date(2026, 1, 31), until=date(2026, 4, 29))[-1] == date(2026, 3, 31)


def test_nothing_before_the_first_date():
    assert monthly(date(2026, 6, 10), start=date(2026, 1, 1), end=date(2026, 6, 9)) == []


def test_days_and_weeks_are_the_same_as_before():
    assert dates(Reminder("Bins", date(2026, 1, 1), "week", interval=2), date(2026, 1, 2), date(2026, 1, 31)) == [
        date(2026, 1, 15), date(2026, 1, 29),
    ]
    assert len(dates(Reminder("Pills", date(2026, 1, 1), "day"), date(2026, 1, 1), date(2026, 12, 31))) == 365


def test_other_words_are_still_refused():
    with pytest.raises(ValueError):
        Reminder("Tax", date(2026, 1, 1), "year")
    with pytest.raises(ValueError):
        Reminder("Tax", date(2026, 1, 1), "month", interval=0)

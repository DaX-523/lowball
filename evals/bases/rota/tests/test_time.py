from datetime import date, datetime

import pytest

from rota.errors import RotaError
from rota.holidays import easter, holiday_name, is_holiday
from rota.timeutil import at, monday_of, parse_day, parse_time, show_hours, show_money, show_time, week_days
from tests.helpers import MONDAY, SUNDAY


@pytest.mark.parametrize("text, minutes", [("00:00", 0), ("9:30", 570), (" 22:00 ", 1320), ("23:59", 1439), ("24:00", 0)])
def test_reads_times(text, minutes):
    assert parse_time(text) == minutes


@pytest.mark.parametrize("text", ["", "24:01", "12:60", "9", "9.30", "noon"])
def test_refuses_what_is_not_a_time(text):
    with pytest.raises(RotaError):
        parse_time(text)


def test_shows_times_hours_and_money():
    assert show_time(570) == "09:30"
    assert show_time(1440 + 30) == "00:30"
    assert show_hours(450) == "7:30"
    assert show_hours(-90) == "-1:30"
    assert show_money(123456) == "1234.56"
    assert show_money(-5) == "-0.05"


def test_days_and_weeks():
    assert parse_day("2027-03-08") == MONDAY
    with pytest.raises(RotaError):
        parse_day("8.3.2027")
    assert monday_of(SUNDAY) == MONDAY
    assert week_days(SUNDAY)[0] == MONDAY and week_days(MONDAY)[-1] == SUNDAY
    assert at(MONDAY, 1440 + 60) == datetime(2027, 3, 9, 1, 0)


@pytest.mark.parametrize("year, day", [(2024, date(2024, 3, 31)), (2025, date(2025, 4, 20)), (2026, date(2026, 4, 5)), (2027, date(2027, 3, 28)), (2038, date(2038, 4, 25))])
def test_easter(year, day):
    assert easter(year) == day


def test_holidays():
    assert holiday_name(date(2027, 3, 29)) == "Easter Monday"
    assert holiday_name(date(2027, 5, 27)) == "Corpus Christi"
    assert holiday_name(date(2027, 12, 25)) == "Christmas"
    assert holiday_name(MONDAY) is None
    assert not is_holiday(date(2027, 3, 28))

from datetime import date

import pytest

from rota.forecast import OVERHEAD, average_rate, forecast, over_budget, shift_cost
from rota.payroll import extra_percent, minutes_by_percent, pay_for, payroll, payslip
from rota.report import hours_by_kind, office_table, week_table
from rota.timeutil import at
from tests.helpers import MONDAY, SATURDAY, SUNDAY, TUESDAY, empty, put

EASTER_MONDAY = date(2027, 3, 29)


@pytest.mark.parametrize("day, minute, percent", [
    (MONDAY, 12 * 60, 0), (MONDAY, 18 * 60 - 1, 0), (MONDAY, 18 * 60, 20), (MONDAY, 22 * 60 - 1, 20), (MONDAY, 22 * 60, 40),
    (MONDAY, 0, 40), (MONDAY, 6 * 60 - 1, 40), (MONDAY, 6 * 60, 0), (SUNDAY, 12 * 60, 50), (SUNDAY, 23 * 60, 50),
    (EASTER_MONDAY, 12 * 60, 100), (EASTER_MONDAY, 23 * 60, 100),
])
def test_what_a_minute_pays_on_top(day, minute, percent):
    assert extra_percent(at(day, minute)) == percent


def test_a_shift_can_have_several_kinds_of_minutes():
    shift = put(empty(), MONDAY, "16:00", "23:00")
    assert minutes_by_percent(shift) == {0: 120, 20: 240, 40: 60}
    assert pay_for(shift, 1500) == (10_500, 1_800)


def test_a_payslip_adds_up_the_shifts():
    schedule = empty()
    put(schedule, MONDAY, "09:00", "17:00", "Bo")
    put(schedule, SUNDAY, "10:00", "14:00", "Bo")
    put(schedule, MONDAY.replace(day=15), "09:00", "17:00", "Bo")
    slip = payslip(schedule, "Bo", MONDAY, SUNDAY)
    assert (slip.minutes, slip.base, slip.extra, slip.total) == (720, 18_000, 3_000, 21_000)


def test_the_payroll_leaves_out_people_without_shifts():
    schedule = empty()
    put(schedule, TUESDAY, "09:00", "10:00", "Cleo")
    put(schedule, TUESDAY, "09:00", "10:00")
    assert [slip.person for slip in payroll(schedule, MONDAY, SUNDAY)] == ["Cleo"]


def test_rounds_half_a_cent_up():
    shift = put(empty(), MONDAY, "09:00", "09:20")
    assert pay_for(shift, 1000)[0] == 333
    assert pay_for(put(empty(), MONDAY, "09:00", "09:30"), 1001)[0] == 501


def test_the_forecast_adds_the_overhead():
    schedule = empty()
    put(schedule, MONDAY, "09:00", "17:00", "Bo")
    costs = forecast(schedule, MONDAY)
    assert OVERHEAD == 29
    assert costs[MONDAY] == 15_480
    assert sum(costs.values()) == 15_480
    assert over_budget(schedule, MONDAY, 15_000) == 480
    assert over_budget(schedule, MONDAY, 16_000) == 0


def test_an_open_shift_costs_what_people_get_on_average():
    schedule = empty()
    assert average_rate(schedule, "waiter") == round((1800 + 1500 + 1650 + 1100) / 4)
    assert average_rate(schedule, "bar") == 1500
    put(schedule, SATURDAY, "10:00", "12:00", role="bar")
    assert forecast(schedule, SATURDAY)[SATURDAY] == 3_870


def test_the_forecast_agrees_with_the_payroll():
    for day, start, end in ((MONDAY, "16:00", "23:30"), (SATURDAY, "18:00", "22:00"), (SUNDAY, "12:00", "20:00"), (EASTER_MONDAY, "17:00", "23:00")):
        shift = put(empty(), day, start, end)
        assert abs(shift_cost(shift, 1500) - sum(pay_for(shift, 1500))) <= 1


def test_hours_of_each_kind():
    schedule = empty()
    shifts = [put(schedule, MONDAY, "16:00", "23:00"), put(schedule, SUNDAY, "10:00", "14:00"), put(schedule, EASTER_MONDAY, "09:00", "10:00")]
    assert hours_by_kind(shifts) == {"normal": 120, "evening": 240, "night": 60, "sunday": 240, "holiday": 60}


def test_the_plan_on_the_wall():
    schedule = empty()
    put(schedule, MONDAY, "09:00", "14:00", "Bo")
    put(schedule, MONDAY, "17:00", "21:00", "Bo")
    put(schedule, TUESDAY, "10:00", "12:30")
    lines = week_table(schedule, MONDAY).splitlines()
    assert lines[0].split() == ["Mon", "8", "Tue", "9", "Wed", "10", "Thu", "11", "Fri", "12", "Sat", "13", "Sun", "14", "Hours"]
    assert lines[2].split() == ["Bo", "09:00-14:00", "17:00-21:00", "9:00"]
    assert lines[-1].split() == ["(open)", "10:00-12:30", "2:30"]
    assert week_table(schedule, EASTER_MONDAY).endswith("2027-03-29 is Easter Monday")


def test_the_table_for_the_office():
    schedule = empty()
    put(schedule, MONDAY, "16:00", "23:00", "Bo")
    head, line = office_table(schedule, MONDAY).splitlines()
    assert head.split() == ["normal", "evening", "night", "sunday", "holiday"]
    assert line.split() == ["Bo", "2:00", "4:00", "1:00", "0:00", "0:00"]

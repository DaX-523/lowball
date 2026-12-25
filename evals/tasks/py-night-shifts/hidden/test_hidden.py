from datetime import date

import pytest

from rota.calendar_export import calendar
from rota.errors import NotAllowed
from rota.model import Person
from rota.payroll import minutes_by_percent, pay_for, payslip
from rota.schedule import Schedule

MONDAY, TUESDAY = date(2027, 3, 8), date(2027, 3, 9)
SATURDAY, SUNDAY = date(2027, 3, 13), date(2027, 3, 14)


@pytest.fixture
def schedule():
    return Schedule([Person("Bo", 1500, ("bar",)), Person("Ada", 1800, ("bar",))])


def put(schedule, day, start, end, person="Bo"):
    return schedule.add(day, start * 60, end * 60 % 1440, "bar", person)[0]


def refused(schedule, *shift):
    with pytest.raises(NotAllowed) as error:
        put(schedule, *shift)
    return [problem.rule for problem in error.value.problems]


def test_no_double_work_after_midnight(schedule):
    put(schedule, MONDAY, 22, 6)
    assert refused(schedule, TUESDAY, 5, 9) == ["overlap"]
    assert refused(schedule, TUESDAY, 0, 4) == ["overlap"]
    put(schedule, TUESDAY, 5, 9, "Ada")


def test_the_order_does_not_matter(schedule):
    put(schedule, TUESDAY, 5, 9)
    assert refused(schedule, MONDAY, 22, 6) == ["overlap"]
    assert len(schedule.shifts()) == 1


def test_overlaps_between_two_shifts(schedule):
    night, early = put(schedule, MONDAY, 22, 6), put(schedule, TUESDAY, 5, 9, "Ada")
    late = put(schedule, TUESDAY, 6, 9, None)
    assert night.overlaps(early) and early.overlaps(night)
    assert not night.overlaps(late) and not late.overlaps(night)


def test_rest_counts_from_the_real_end(schedule):
    put(schedule, MONDAY, 22, 6)
    assert refused(schedule, TUESDAY, 12, 16) == ["rest"]
    assert refused(schedule, TUESDAY, 16, 20) == ["rest"]
    put(schedule, TUESDAY, 17, 21)


def test_rest_before_a_shift_that_is_there_already(schedule):
    put(schedule, TUESDAY, 12, 16)
    assert refused(schedule, MONDAY, 22, 6) == ["rest"]


def test_rest_after_a_shift_that_ends_at_midnight(schedule):
    put(schedule, MONDAY, 16, 24)
    assert refused(schedule, TUESDAY, 10, 14) == ["rest"]
    put(schedule, TUESDAY, 11, 14)


def test_the_text_says_how_much_rest(schedule):
    put(schedule, MONDAY, 22, 6)
    with pytest.raises(NotAllowed, match="6:00 hours of rest"):
        put(schedule, TUESDAY, 12, 16)


@pytest.mark.parametrize("day, minutes", [
    (SATURDAY, {40: 120, 50: 360}),
    (SUNDAY, {50: 120, 40: 360}),
    (MONDAY, {40: 480}),
    (date(2027, 10, 25), {40: 120, 100: 360}),
    (date(2027, 10, 26), {100: 120, 40: 360}),
    (date(2027, 12, 31), {40: 120, 100: 360}),
])
def test_each_hour_is_paid_for_its_own_day(schedule, day, minutes):
    assert minutes_by_percent(put(schedule, day, 22, 6)) == minutes


def test_the_payslip(schedule):
    shift = put(schedule, SATURDAY, 22, 6)
    assert pay_for(shift, 1500) == (12_000, 5_700)
    slip = payslip(schedule, "Bo", SATURDAY, SATURDAY)
    assert (slip.minutes, slip.total) == (480, 17_700)


def test_the_calendar(schedule):
    put(schedule, MONDAY, 22, 6)
    put(schedule, date(2027, 3, 31), 16, 24)
    put(schedule, SATURDAY, 10, 14)
    lines = calendar(schedule.shifts_of("Bo"), "Bo").split("\r\n")
    times = [line for line in lines if line.startswith("DT")]
    assert times == [
        "DTSTART:20270308T220000", "DTEND:20270309T060000",
        "DTSTART:20270313T100000", "DTEND:20270313T140000",
        "DTSTART:20270331T160000", "DTEND:20270401T000000",
    ]


def test_day_shifts_stay_as_they_are(schedule):
    shift = put(schedule, MONDAY, 16, 23)
    assert minutes_by_percent(shift) == {0: 120, 20: 240, 40: 60}
    assert refused(schedule, MONDAY, 22, 23) == ["overlap"]
    assert refused(schedule, TUESDAY, 9, 12) == ["rest"]
    put(schedule, MONDAY, 10, 16)
    put(schedule, TUESDAY, 10, 12)

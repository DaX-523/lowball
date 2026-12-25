import csv
import io
import json
from datetime import date

import pytest

from rota.csvio import export_shifts, import_shifts
from rota.errors import NotAllowed, RotaError
from rota.forecast import forecast, shift_cost
from rota.model import Person, Shift
from rota.payroll import pay_for, payslip
from rota.planner import copy_week
from rota.report import week_table
from rota.schedule import Schedule
from rota.store import load, save

MONDAY = date(2027, 3, 8)
PERSON = {"name": "Bo", "rate": 1500, "roles": ["waiter"], "hours": 38, "email": "", "minor": False}


def empty():
    return Schedule([Person("Bo", 1500)])


def put(schedule, start, end, person="Bo", **extra):
    return schedule.add(MONDAY, start * 60, end * 60 % 1440, "waiter", person, **extra)[0]


def test_a_shift_has_no_break_unless_somebody_says_so():
    shift = put(empty(), 9, 17)
    assert (shift.break_minutes, shift.minutes, shift.paid_minutes) == (0, 480, 480)
    shift = Shift(1, "Bo", MONDAY, 22 * 60, 6 * 60, "waiter", break_minutes=45)
    assert (shift.minutes, shift.paid_minutes) == (480, 435)


def test_refuses_breaks_that_do_not_fit():
    for minutes in (-1, 480, 500):
        with pytest.raises(RotaError):
            put(empty(), 9, 17, break_minutes=minutes)
    assert put(empty(), 9, 17, break_minutes=479).paid_minutes == 1


def test_a_break_is_not_paid():
    schedule = empty()
    shift = put(schedule, 9, 17, break_minutes=30)
    assert pay_for(shift, 1500) == (11_250, 0)
    slip = payslip(schedule, "Bo", MONDAY, MONDAY)
    assert (slip.minutes, slip.base, slip.extra) == (450, 11_250, 0)


def test_the_extra_is_paid_as_if_there_was_no_break():
    shift = put(empty(), 16, 23, break_minutes=30)
    assert pay_for(shift, 1500) == (9_750, 1_800)


def test_the_forecast_costs_the_same():
    for start, end, minutes in ((9, 17, 30), (16, 23, 45), (22, 6, 60), (9, 12, 0)):
        shift = put(empty(), start, end, break_minutes=minutes)
        assert abs(shift_cost(shift, 1500) - sum(pay_for(shift, 1500))) <= 1
    schedule = empty()
    put(schedule, 9, 17, break_minutes=30)
    assert abs(forecast(schedule, MONDAY)[MONDAY] - 14_513) <= 1


def test_an_open_shift_with_a_break_costs_less_too():
    schedule = empty()
    put(schedule, 9, 17, None, break_minutes=60)
    assert abs(forecast(schedule, MONDAY)[MONDAY] - 13_545) <= 1


def test_saves_and_loads_the_break():
    schedule = empty()
    shift = put(schedule, 9, 17, break_minutes=30)
    again, _swaps = load(save(schedule))
    assert again.shift(shift.id) == shift
    assert again.shift(shift.id).break_minutes == 30


def test_loads_files_from_before():
    shift = {"id": 4, "person": "Bo", "day": "2027-03-08", "role": "waiter"}
    first = {"version": 1, "people": [PERSON], "absences": [], "shifts": [{**shift, "start": "09:00", "end": "17:30"}]}
    second = {"version": 2, "people": [PERSON], "absences": [], "swaps": [], "shifts": [{**shift, "start": 540, "end": 1050, "note": "Keys"}]}
    for data in (first, second):
        schedule, _swaps = load(json.dumps(data))
        assert (schedule.shift(4).minutes, schedule.shift(4).break_minutes) == (510, 0)
        assert load(save(schedule))[0].shifts() == schedule.shifts()
    assert schedule.shift(4).note == "Keys"


def test_the_column_in_a_csv_file():
    shift = put(empty(), 9, 17, break_minutes=30)
    [row] = csv.DictReader(io.StringIO(export_shifts([shift])))
    assert row["Break"] == "30"
    [again] = import_shifts(empty(), export_shifts([shift]))
    assert again.break_minutes == 30
    [without] = import_shifts(empty(), "Name,Day,From,To,Role\nBo,2027-03-08,09:00,17:00,waiter\n")
    assert without.break_minutes == 0


def test_a_csv_file_with_a_break_that_makes_no_sense():
    for text in ("480", "-5", "soon"):
        schedule = empty()
        with pytest.raises(RotaError):
            import_shifts(schedule, f"Name,Day,From,To,Role,Break\nBo,2027-03-08,09:00,17:00,waiter,{text}\n")
        assert schedule.shifts() == []


def test_a_copied_week_has_the_same_breaks():
    schedule = empty()
    put(schedule, 9, 17, break_minutes=30, note="Keys")
    [copy] = copy_week(schedule, MONDAY, date(2027, 3, 15))
    assert (copy.break_minutes, copy.note) == (30, "Keys")


def test_moves_and_new_people_keep_the_break():
    schedule = empty()
    shift = put(schedule, 9, 17, None, break_minutes=30)
    schedule.assign(shift.id, "Bo")
    schedule.move(shift.id, end=16 * 60)
    assert schedule.shift(shift.id).break_minutes == 30


def test_the_rules_and_the_plan_look_at_the_whole_shift():
    schedule = empty()
    with pytest.raises(NotAllowed):
        schedule.add(MONDAY, 8 * 60, 18 * 60 + 1, "waiter", "Bo", break_minutes=60)
    put(schedule, 9, 17, break_minutes=60)
    assert week_table(schedule, MONDAY).splitlines()[1].split() == ["Bo", "09:00-17:00", "8:00"]

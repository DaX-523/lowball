from contextlib import contextmanager
from importlib import import_module
from datetime import date, datetime

import pytest

from rota.forecast import shift_cost
from rota.model import Person
from rota.payroll import extra_percent, minutes_by_percent, pay_for
from rota.report import hours_by_kind, office_table
from rota.schedule import Schedule

MONDAY, SUNDAY, EASTER_MONDAY = date(2027, 3, 8), date(2027, 3, 14), date(2027, 3, 29)


def rates():
    """The new module. It is not there before the change, so only the tests that need it load it."""
    return import_module("rota.rates")


@contextmanager
def rules(change):
    """Changes the list, and puts it back afterwards."""
    found = rates().RULES
    before = list(found)
    try:
        change(found)
        yield
    finally:
        found[:] = before


def put(schedule, day, start, end):
    return schedule.add(day, start * 60, end * 60 % 1440, "waiter", "Bo")[0]


def new():
    return Schedule([Person("Bo", 1500)])


def lunch(percent=300):
    return rates().Rule("lunch", percent, lambda moment: moment.hour == 12)


def head(table):
    return table.splitlines()[0].split()


def test_the_list():
    assert [(rule.name, rule.percent) for rule in rates().RULES] == [("evening", 20), ("night", 40), ("sunday", 50), ("holiday", 100)]


@pytest.mark.parametrize("moment, name", [
    (datetime(2027, 3, 8, 12), None), (datetime(2027, 3, 8, 17, 59), None), (datetime(2027, 3, 8, 18), "evening"),
    (datetime(2027, 3, 8, 21, 59), "evening"), (datetime(2027, 3, 8, 22), "night"), (datetime(2027, 3, 9, 5, 59), "night"),
    (datetime(2027, 3, 9, 6), None), (datetime(2027, 3, 14, 23), "sunday"), (datetime(2027, 3, 29, 23), "holiday"),
    (datetime(2027, 8, 15, 12), "holiday"),
])
def test_the_best_rule(moment, name):
    rule = rates().best(moment)
    assert (rule.name if rule else None) == name
    assert extra_percent(moment) == (rule.percent if rule else 0)


def test_everything_costs_the_same_as_before():
    for day, start, end, percents, pay in (
        (MONDAY, 16, 23, {0: 120, 20: 240, 40: 60}, (10_500, 1_800)),
        (SUNDAY, 20, 2, {50: 240, 40: 120}, (9_000, 4_200)),
        (EASTER_MONDAY, 17, 1, {100: 420, 40: 60}, (12_000, 11_100)),
    ):
        shift = put(new(), day, start, end)
        assert minutes_by_percent(shift) == percents
        assert pay_for(shift, 1500) == pay
        assert shift_cost(shift, 1500) == sum(pay)


def test_the_office_table_is_the_same_as_before():
    schedule = new()
    put(schedule, MONDAY, 16, 23)
    head_line, line = office_table(schedule, MONDAY).splitlines()
    assert head_line.split() == ["normal", "evening", "night", "sunday", "holiday"]
    assert line.split() == ["Bo", "2:00", "4:00", "1:00", "0:00", "0:00"]


def test_all_three_follow_a_new_rule():
    schedule = new()
    shift = put(schedule, MONDAY, 10, 14)
    with rules(lambda found: found.append(lunch())):
        assert pay_for(shift, 1500) == (6_000, 4_500)
        assert shift_cost(shift, 1500) == 10_500
        assert hours_by_kind([shift])["lunch"] == 60
        assert hours_by_kind([shift])["normal"] == 180
        assert head(office_table(schedule, MONDAY)) == ["normal", "evening", "night", "sunday", "holiday", "lunch"]
    assert shift_cost(shift, 1500) == 6_000
    assert "lunch" not in office_table(schedule, MONDAY)


def test_all_three_follow_when_a_rule_goes_away():
    schedule = new()
    shift = put(schedule, SUNDAY, 16, 20)
    with rules(lambda found: found.pop(2)):
        assert pay_for(shift, 1500) == (6_000, 600)
        assert shift_cost(shift, 1500) == 6_600
        assert hours_by_kind([shift]) == {"normal": 120, "evening": 120, "night": 0, "holiday": 0}
        assert head(office_table(schedule, SUNDAY)) == ["normal", "evening", "night", "holiday"]


def test_the_columns_have_the_order_of_the_list():
    schedule = new()
    shift = put(schedule, EASTER_MONDAY, 10, 14)
    with rules(lambda found: found.insert(0, lunch(60))):
        assert head(office_table(schedule, EASTER_MONDAY)) == ["normal", "lunch", "evening", "night", "sunday", "holiday"]
        assert hours_by_kind([shift])["holiday"] == 240
        assert shift_cost(shift, 1500) == 12_000

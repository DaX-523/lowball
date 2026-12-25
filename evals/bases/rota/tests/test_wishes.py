from datetime import date

import pytest

from rota.errors import RotaError
from rota.templates import apply, parse_template
from rota.wishes import DISLIKES, LIKES, Wish, against, score
from tests.helpers import MONDAY, SATURDAY, SUNDAY, TUESDAY, empty, put

WISHES = [Wish("Bo", 0, 18 * 60, 24 * 60, DISLIKES), Wish("Bo", 1, 9 * 60, 12 * 60, LIKES), Wish("Cleo", 6, 0, 24 * 60, DISLIKES)]


def test_scores_a_shift_by_the_wishes_of_its_person():
    schedule = empty()
    assert score(put(schedule, MONDAY, "16:00", "20:00", "Bo"), WISHES) == -0.5
    assert score(put(schedule, TUESDAY, "09:00", "12:00", "Bo"), WISHES) == 1
    assert score(put(schedule, MONDAY, "16:00", "20:00", "Ada"), WISHES) == 0
    assert score(put(schedule, SUNDAY, "16:00", "20:00"), WISHES) == 0


def test_a_wish_also_counts_after_midnight():
    shift = put(empty(), SATURDAY, "22:00", "02:00", "Cleo")
    assert WISHES[2].minutes_in(shift) == 120
    assert score(shift, WISHES) == -0.5


def test_lists_what_goes_against_wishes_with_the_worst_first():
    schedule = empty()
    some, all_of_it = put(schedule, MONDAY, "16:00", "20:00", "Bo"), put(schedule, SUNDAY, "10:00", "14:00", "Cleo")
    assert against(schedule, WISHES, MONDAY) == [
        (all_of_it, "Cleo would rather not work on Sunday from 00:00 to 24:00"),
        (some, "Bo would rather not work on Monday from 18:00 to 24:00"),
    ]


def test_refuses_wishes_that_make_no_sense():
    for bad in ((7, 0, 60, LIKES), (0, 60, 60, LIKES), (0, 0, 1441, LIKES), (0, 0, 60, 0)):
        with pytest.raises(RotaError):
            Wish("Bo", *bad)


def test_a_template_makes_a_week():
    slots = parse_template("# Normal week\nMon-Tue 09:00-17:00 Waiter x2\n\nSat 18:00-02:00 bar\n")
    assert len(slots) == 3
    schedule = empty()
    added = apply(schedule, slots, SUNDAY)
    assert [shift.describe() for shift in added] == [
        "2027-03-08 09:00-17:00 waiter", "2027-03-08 09:00-17:00 waiter",
        "2027-03-09 09:00-17:00 waiter", "2027-03-09 09:00-17:00 waiter",
        "2027-03-13 18:00-02:00 bar",
    ]
    assert len(apply(schedule, slots, date(2027, 3, 29))) == 3
    assert len(apply(schedule, slots, date(2027, 4, 5), closed_on_holidays=False)) == 5


@pytest.mark.parametrize("line", ["Mon", "Mon 9-17", "Fri-Mon 09:00-17:00 bar", "Noday 09:00-17:00 bar", "Mon 09:00-17:00 bar x0", "Mon 09:00-17:00 bar two"])
def test_refuses_lines_that_it_cannot_read(line):
    with pytest.raises(RotaError):
        parse_template(line)

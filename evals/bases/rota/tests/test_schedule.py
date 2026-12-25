import pytest

from rota.absences import Absence
from rota.errors import NotAllowed, NotFound, RotaError
from rota.model import Person, Shift
from tests.helpers import MONDAY, SATURDAY, SUNDAY, TUESDAY, WEDNESDAY, empty, put


def rules_broken(error):
    return [problem.rule for problem in error.value.problems]


def test_a_shift_knows_how_long_it_is():
    schedule = empty()
    assert put(schedule, MONDAY, "09:00", "17:30").minutes == 510
    late = put(schedule, MONDAY, "17:00", "01:00")
    assert late.minutes == 480
    assert late.end_at.date() == TUESDAY


def test_refuses_people_and_shifts_that_make_no_sense():
    for bad in (dict(name=" ", rate=1), dict(name="Eve", rate=0), dict(name="Eve", rate=1, roles=()), dict(name="Eve", rate=1, roles=("pilot",))):
        with pytest.raises(RotaError):
            Person(**bad)
    for start, end, role in ((540, 540, "bar"), (-1, 60, "bar"), (0, 1440, "bar"), (0, 60, "pilot")):
        with pytest.raises(RotaError):
            Shift(1, None, MONDAY, start, end, role)


def test_nobody_works_twice_at_the_same_time():
    schedule = empty()
    put(schedule, MONDAY, "09:00", "14:00", "Bo")
    with pytest.raises(NotAllowed) as error:
        put(schedule, MONDAY, "13:00", "18:00", "Bo")
    assert rules_broken(error) == ["overlap"]
    put(schedule, MONDAY, "14:00", "18:00", "Bo")
    put(schedule, MONDAY, "13:00", "18:00", "Ada")
    assert len(schedule.shifts()) == 3


def test_eleven_hours_of_rest():
    schedule = empty()
    put(schedule, MONDAY, "15:00", "23:00", "Bo")
    with pytest.raises(NotAllowed) as error:
        put(schedule, TUESDAY, "09:00", "15:00", "Bo")
    assert rules_broken(error) == ["rest"]
    assert "10:00 hours of rest" in str(error.value)
    put(schedule, TUESDAY, "10:00", "15:00", "Bo")


def test_long_shifts_and_long_weeks():
    schedule = empty()
    with pytest.raises(NotAllowed) as error:
        put(schedule, MONDAY, "08:00", "18:01", "Ada")
    assert rules_broken(error) == ["length"]
    for offset in range(4):
        put(schedule, MONDAY.replace(day=8 + offset), "08:00", "18:00", "Ada")
    _shift, warnings = schedule.add(MONDAY.replace(day=12), 480, 960, "cook", "Ada")
    assert [problem.rule for problem in warnings] == ["contract"]
    with pytest.raises(NotAllowed) as error:
        put(schedule, SATURDAY, "08:00", "09:00", "Ada")
    assert rules_broken(error) == ["week"]


def test_roles_absences_and_minors():
    schedule = empty()
    schedule.absences.add(Absence("Bo", TUESDAY, WEDNESDAY, "sick"))
    for day, start, end, person, role, rule in (
        (MONDAY, "09:00", "12:00", "Bo", "cook", "role"),
        (TUESDAY, "09:00", "12:00", "Bo", "bar", "absence"),
        (MONDAY, "17:00", "22:30", "Dan", "waiter", "minor"),
        (MONDAY, "05:30", "09:00", "Dan", "waiter", "minor"),
    ):
        with pytest.raises(NotAllowed) as error:
            put(schedule, day, start, end, person, role)
        assert rules_broken(error) == [rule]
    put(schedule, MONDAY, "17:00", "22:00", "Dan")


def test_absences_do_not_overlap_and_count_days():
    schedule = empty()
    schedule.absences.add(Absence("Bo", MONDAY, SUNDAY))
    assert schedule.absences.days_taken("Bo", 2027) == 6
    with pytest.raises(RotaError):
        schedule.absences.add(Absence("Bo", SUNDAY, SUNDAY, "sick"))
    schedule.absences.add(Absence("Ada", SUNDAY, SUNDAY, "sick"))
    assert schedule.absences.days_taken("Ada", 2027) == 0
    assert len(schedule.absences) == 2


def test_moves_and_removes_shifts():
    schedule = empty()
    shift = put(schedule, MONDAY, "09:00", "14:00", "Bo")
    put(schedule, TUESDAY, "09:00", "14:00", "Bo")
    with pytest.raises(NotAllowed):
        schedule.move(shift.id, day=TUESDAY)
    moved, _warnings = schedule.move(shift.id, end=15 * 60)
    assert schedule.shift(shift.id) == moved
    assert moved.minutes == 360
    schedule.remove(shift.id)
    with pytest.raises(NotFound):
        schedule.shift(shift.id)
    assert put(schedule, MONDAY, "09:00", "14:00").id == 3


def test_a_swap_changes_both_or_nothing():
    schedule = empty()
    first = put(schedule, MONDAY, "09:00", "14:00", "Bo")
    second = put(schedule, TUESDAY, "09:00", "14:00", "Ada", "cook")
    with pytest.raises(NotAllowed) as error:
        schedule.swap(first.id, second.id)
    assert rules_broken(error) == ["role"]
    assert schedule.shift(first.id).person == "Bo"
    third = put(schedule, WEDNESDAY, "09:00", "14:00", "Cleo")
    schedule.swap(first.id, third.id)
    assert (schedule.shift(first.id).person, schedule.shift(third.id).person) == ("Cleo", "Bo")


def test_shifts_of_somebody_who_leaves_are_open():
    schedule = empty()
    shift = put(schedule, MONDAY, "09:00", "14:00", "Bo")
    schedule.remove_person("Bo")
    assert schedule.open_shifts() == [shift.given_to(None)]
    with pytest.raises(NotFound):
        schedule.person("Bo")


def test_finds_shifts_by_week_and_day():
    schedule = empty()
    late = put(schedule, SUNDAY, "12:00", "18:00")
    early = put(schedule, MONDAY, "09:00", "14:00")
    put(schedule, MONDAY.replace(day=15), "09:00", "14:00")
    assert schedule.shifts(week=WEDNESDAY) == [early, late]
    assert schedule.shifts(day=SUNDAY) == [late]

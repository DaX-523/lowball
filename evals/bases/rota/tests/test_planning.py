from datetime import date

import pytest

from rota.absences import Absence
from rota.demand import Need, gaps
from rota.errors import RotaError
from rota.fairness import free_weekends, shares
from rota.notify import Notifier, Outbox
from rota.planner import candidates, copy_week, fill
from rota.swaps import Swaps
from tests.helpers import MONDAY, SATURDAY, SUNDAY, TUESDAY, WEDNESDAY, empty, put


def test_finds_the_times_with_too_few_people():
    schedule = empty()
    needs = [Need((0, 1), 9 * 60, 17 * 60, "waiter", 2), Need((0,), 9 * 60, 12 * 60, "cook")]
    put(schedule, MONDAY, "09:00", "17:00", "Bo")
    put(schedule, MONDAY, "11:00", "14:00", "Cleo")
    put(schedule, MONDAY, "09:00", "12:00", "Ada", "cook")
    put(schedule, TUESDAY, "09:00", "17:00")
    assert [gap.describe() for gap in gaps(schedule, needs, MONDAY)] == [
        "2027-03-08 09:00-11:00: 1 waiter missing",
        "2027-03-08 14:00-17:00: 1 waiter missing",
        "2027-03-09 09:00-17:00: 2 waiters missing",
    ]


def test_a_need_can_go_on_after_midnight():
    schedule = empty()
    need = Need((5,), 20 * 60, 2 * 60, "bar")
    put(schedule, SATURDAY, "20:00", "01:00", "Bo", "bar")
    assert [gap.describe() for gap in gaps(schedule, [need], MONDAY)] == ["2027-03-13 01:00-02:00: 1 bar missing"]
    for bad in (dict(weekdays=()), dict(weekdays=(7,)), dict(end=1200), dict(count=0)):
        with pytest.raises(RotaError):
            Need(**{"weekdays": (5,), "start": 1200, "end": 120, "role": "bar", **bad})


def test_the_planner_prefers_people_with_few_hours():
    schedule = empty()
    put(schedule, MONDAY, "09:00", "17:00", "Bo")
    shift = put(schedule, WEDNESDAY, "10:00", "14:00")
    assert candidates(schedule, shift) == ["Dan", "Cleo", "Ada", "Bo"]
    schedule.absences.add(Absence("Dan", WEDNESDAY, WEDNESDAY))
    assert candidates(schedule, shift) == ["Cleo", "Ada", "Bo"]


def test_the_planner_fills_what_it_can():
    schedule = empty()
    put(schedule, MONDAY, "10:00", "14:00")
    put(schedule, MONDAY, "10:00", "14:00", role="bar")
    first = put(schedule, MONDAY, "10:00", "14:00", role="cook")
    second = put(schedule, MONDAY, "12:00", "16:00", role="cook")
    assert fill(schedule, MONDAY) == [second]
    assert schedule.shift(first.id).person == "Ada"
    assert len(schedule.open_shifts()) == 1


def test_copies_a_week_without_the_people():
    schedule = empty()
    put(schedule, MONDAY, "10:00", "14:00", "Bo", note="Deliveries")
    [copy] = copy_week(schedule, MONDAY, date(2027, 3, 15))
    assert (copy.day, copy.person, copy.note) == (date(2027, 3, 15), None, "Deliveries")


def test_a_swap_from_the_question_to_the_change():
    schedule = empty()
    mine, theirs = put(schedule, MONDAY, "10:00", "14:00", "Bo"), put(schedule, TUESDAY, "10:00", "14:00", "Cleo")
    swaps = Swaps(schedule)
    swap = swaps.ask(mine.id, theirs.id)
    with pytest.raises(RotaError):
        swaps.ask(theirs.id, mine.id)
    with pytest.raises(RotaError):
        swaps.accept(swap.id, "Bo")
    with pytest.raises(RotaError):
        swaps.approve(swap.id)
    swaps.accept(swap.id, "Cleo")
    assert swaps.approve(swap.id).state == "approved"
    assert schedule.shift(mine.id).person == "Cleo"
    with pytest.raises(RotaError):
        swaps.refuse(swap.id)


def test_a_swap_that_breaks_a_rule_is_refused_with_the_reason():
    schedule = empty()
    mine, theirs = put(schedule, MONDAY, "10:00", "14:00", "Bo", "bar"), put(schedule, TUESDAY, "10:00", "14:00", "Cleo")
    swaps = Swaps(schedule)
    swap = swaps.ask(mine.id, theirs.id)
    swaps.accept(swap.id, "Cleo")
    refused = swaps.approve(swap.id)
    assert refused.state == "refused"
    assert "does not work as bar" in refused.why
    assert schedule.shift(mine.id).person == "Bo"


def test_tells_people_only_what_concerns_them():
    schedule = empty()
    outbox = Outbox()
    Notifier(schedule, outbox)
    shift = put(schedule, MONDAY, "10:00", "14:00", "Bo", note="Bring keys")
    schedule.assign(shift.id, "Cleo")
    schedule.move(shift.id, start=11 * 60)
    schedule.move(shift.id, note="No keys")
    messages = outbox.flush()
    assert list(messages) == ["Bo", "Cleo"]
    assert messages["Bo"].splitlines()[2:] == [
        "- You have a new shift: 2027-03-08 10:00-14:00 waiter (Bring keys)",
        "- You do not work this shift any more: 2027-03-08 10:00-14:00 waiter",
    ]
    assert "It was 2027-03-08 10:00-14:00 waiter, and now it is 2027-03-08 11:00-14:00 waiter" in messages["Cleo"]
    assert outbox.flush() == {}


def test_who_gets_the_shifts_that_nobody_likes():
    schedule = empty()
    put(schedule, SATURDAY, "10:00", "14:00", "Bo")
    put(schedule, SUNDAY, "16:00", "23:30", "Bo")
    put(schedule, MONDAY, "10:00", "14:00", "Cleo")
    first, *others = shares(schedule, MONDAY, SUNDAY)
    assert (first.person, first.shifts, first.weekends, first.late, first.unpopular) == ("Bo", 2, 2, 1, 3)
    assert [share.unpopular for share in others] == [0, 0, 0]
    assert free_weekends(schedule, "Bo", MONDAY, 3) == 2
    assert free_weekends(schedule, "Cleo", MONDAY, 3) == 3


def test_people_with_a_full_contract_come_last():
    schedule = empty()
    for offset in range(3):
        put(schedule, MONDAY.replace(day=8 + offset), "09:00", "16:00", "Cleo")
    shift = put(schedule, MONDAY.replace(day=12), "10:00", "14:00", role="waiter")
    names = candidates(schedule, shift)
    assert names[-1] == "Cleo"
    assert set(names) == {"Ada", "Bo", "Cleo", "Dan"}


def test_the_notifier_hears_about_swaps_and_people_who_leave():
    schedule = empty()
    mine, theirs = put(schedule, MONDAY, "10:00", "14:00", "Bo"), put(schedule, TUESDAY, "10:00", "14:00", "Cleo")
    outbox = Outbox()
    Notifier(schedule, outbox)
    schedule.swap(mine.id, theirs.id)
    assert [len(message.splitlines()) for message in outbox.flush().values()] == [4, 4]
    schedule.remove_person("Bo")
    assert list(outbox.flush()) == ["Bo"]
    assert [shift.id for shift in schedule.open_shifts()] == [theirs.id]

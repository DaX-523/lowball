"""A normal week, that can be put into the plan again and again."""
from dataclasses import dataclass
from datetime import timedelta

from rota.errors import RotaError
from rota.holidays import is_holiday
from rota.timeutil import monday_of, parse_time


@dataclass(frozen=True)
class Slot:
    #: Monday is 0.
    weekday: int
    start: int
    end: int
    role: str
    count: int = 1


def parse_template(text):
    """Reads lines such as `Mon-Fri 09:00-17:00 waiter x2`. Lines with a `#` in front do not count."""
    names = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
    slots = []
    for number, line in enumerate(text.splitlines(), start=1):
        if not line.strip() or line.strip().startswith("#"):
            continue
        try:
            days, times, role, *count = line.split()
            first, _dash, last = days.lower().partition("-")
            start, end = times.split("-")
            weekdays = range(names.index(first), names.index(last or first) + 1)
            many = int(count[0].removeprefix("x")) if count else 1
        except (ValueError, IndexError):
            raise RotaError(f'Line {number}: "{line.strip()}" does not look like "Mon-Fri 09:00-17:00 waiter x2"') from None
        if not weekdays or many < 1:
            raise RotaError(f"Line {number}: this is for nobody")
        slots.extend(Slot(weekday, parse_time(start), parse_time(end), role.lower(), many) for weekday in weekdays)
    return slots


def apply(schedule, slots, week, closed_on_holidays=True):
    """Adds an open shift for each slot. Returns the new shifts."""
    monday = monday_of(week)
    added = []
    for slot in slots:
        day = monday + timedelta(days=slot.weekday)
        if closed_on_holidays and is_holiday(day):
            continue
        for _number in range(slot.count):
            shift, _warnings = schedule.add(day, slot.start, slot.end, slot.role)
            added.append(shift)
    return added

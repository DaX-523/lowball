from datetime import date

from rota.model import Person
from rota.schedule import Schedule
from rota.timeutil import parse_time

#: A Monday without a public holiday in its week.
MONDAY = date(2027, 3, 8)
TUESDAY = date(2027, 3, 9)
WEDNESDAY = date(2027, 3, 10)
SATURDAY = date(2027, 3, 13)
SUNDAY = date(2027, 3, 14)


def team():
    return [
        Person("Ada", 1800, ("cook", "waiter"), email="ada@example.com"),
        Person("Bo", 1500, ("waiter", "bar")),
        Person("Cleo", 1650, ("waiter", "host"), hours=20),
        Person("Dan", 1100, ("waiter",), hours=20, minor=True),
    ]


def empty():
    return Schedule(team())


def put(schedule, day, start, end, person=None, role="waiter", **extra):
    """Adds a shift with times as people write them."""
    shift, _warnings = schedule.add(day, parse_time(start), parse_time(end), role, person, **extra)
    return shift

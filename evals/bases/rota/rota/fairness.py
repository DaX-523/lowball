"""Who got the shifts that nobody likes, over some weeks."""
from dataclasses import dataclass
from datetime import timedelta

from rota.holidays import is_holiday
from rota.timeutil import monday_of


@dataclass(frozen=True)
class Share:
    person: str
    shifts: int
    #: Shifts that touch a Saturday or a Sunday.
    weekends: int
    #: Shifts that touch a public holiday.
    holidays: int
    #: Shifts that end after 23:00 or on the next day.
    late: int

    @property
    def unpopular(self):
        """One number to compare people. A holiday counts double."""
        return self.weekends + 2 * self.holidays + self.late


def days_of(shift):
    """The day it starts on, and the next one if it goes on after midnight."""
    last = (shift.end_at - timedelta(minutes=1)).date()
    return [shift.day] if last == shift.day else [shift.day, last]


def shares(schedule, first, last):
    """For shifts that start from `first` to `last`, the person with the most unpopular ones first."""
    found = []
    for person in schedule.people:
        shifts = [shift for shift in schedule.shifts_of(person.name) if first <= shift.day <= last]
        found.append(Share(
            person=person.name,
            shifts=len(shifts),
            weekends=sum(1 for shift in shifts if any(day.weekday() >= 5 for day in days_of(shift))),
            holidays=sum(1 for shift in shifts if any(is_holiday(day) for day in days_of(shift))),
            late=sum(1 for shift in shifts if shift.start + shift.minutes > 23 * 60),
        ))
    return sorted(found, key=lambda share: (-share.unpopular, share.person))


def free_weekends(schedule, name, first, weeks):
    """How many of these weekends a person has off, both days."""
    schedule.person(name)
    monday = monday_of(first)
    busy = {day for shift in schedule.shifts_of(name) for day in days_of(shift)}
    weekends = [(monday + timedelta(days=7 * week + 5), monday + timedelta(days=7 * week + 6)) for week in range(weeks)]
    return sum(1 for saturday, sunday in weekends if saturday not in busy and sunday not in busy)

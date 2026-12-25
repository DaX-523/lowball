"""What the law and the contracts allow. Each rule looks at one shift and the other shifts of that person."""
from dataclasses import dataclass
from datetime import timedelta

from rota.timeutil import DAY_MINUTES, at, monday_of, show_hours, show_time

MIN_REST = timedelta(hours=11)
MAX_SHIFT = 10 * 60
MAX_WEEK = 48 * 60
#: Minors go home at this time, and start no earlier than the next one.
MINOR_LATEST = 22 * 60
MINOR_EARLIEST = 6 * 60


@dataclass(frozen=True)
class Problem:
    rule: str
    text: str
    #: A warning does not stop anybody.
    warning: bool = False


def check(shift, person, others, absences):
    """All problems this shift would have. `others` are the other shifts of the same person."""
    problems = [
        *_role(shift, person),
        *_absence(shift, person, absences),
        *_length(shift),
        *_overlap(shift, others),
        *_rest(shift, others),
        *_week(shift, person, others),
        *_minor(shift, person),
    ]
    return problems


def blocking(problems):
    return [problem for problem in problems if not problem.warning]


def _role(shift, person):
    if shift.role not in person.roles:
        yield Problem("role", f"{person.name} does not work as {shift.role}")


def _absence(shift, person, absences):
    """The day it ends on counts too."""
    for day in sorted({shift.day, (shift.end_at - timedelta(minutes=1)).date()}):
        absence = absences.on(person.name, day)
        if absence:
            yield Problem("absence", f"{person.name} is away on {day} ({absence.kind})")


def _length(shift):
    if shift.minutes > MAX_SHIFT:
        yield Problem("length", f"{show_hours(shift.minutes)} hours is too long for one shift")


def _overlap(shift, others):
    for other in others:
        if shift.overlaps(other):
            yield Problem("overlap", f"{other.person} works at that time already: {other.describe()}")


def _rest(shift, others):
    for other in others:
        if shift.overlaps(other):
            continue
        first, second = sorted((shift, other), key=lambda entry: entry.start_at)
        rest = second.start_at - at(first.day, first.end)
        # A second shift on the same day is a split shift, which has no rest in between.
        if rest < MIN_REST and first.day != second.day:
            hours = show_hours(int(rest.total_seconds()) // 60)
            yield Problem("rest", f"Only {hours} hours of rest between {first.describe()} and {second.describe()}")


def _week(shift, person, others):
    """A shift belongs to the week that it starts in."""
    monday = monday_of(shift.day)
    total = shift.minutes + sum(other.minutes for other in others if monday_of(other.day) == monday)
    if total > MAX_WEEK:
        yield Problem("week", f"{person.name} would work {show_hours(total)} hours in the week of {monday}")
    elif total > person.hours * 60:
        yield Problem("contract", f"{person.name} would work {show_hours(total)} hours, and the contract says {person.hours}", warning=True)


def _minor(shift, person):
    if not person.minor:
        return
    if shift.start < MINOR_EARLIEST or shift.start + shift.minutes > MINOR_LATEST:
        yield Problem("minor", f"{person.name} is under 18 and cannot work before {show_time(MINOR_EARLIEST)} or after {show_time(MINOR_LATEST)}")
    if shift.minutes > 8 * 60:
        yield Problem("minor", f"{person.name} is under 18 and cannot work more than 8 hours")


assert MAX_SHIFT < DAY_MINUTES

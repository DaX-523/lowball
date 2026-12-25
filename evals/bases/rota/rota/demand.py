"""How many people we need, and where the plan has too few."""
from dataclasses import dataclass
from datetime import date

from rota.errors import RotaError
from rota.timeutil import DAY_MINUTES, at, show_time, week_days


@dataclass(frozen=True)
class Need:
    """On these weekdays (Monday is 0), from `start` to `end`, we need `count` people in a role."""

    weekdays: tuple
    start: int
    end: int
    role: str
    count: int = 1

    def __post_init__(self):
        if not self.weekdays or any(day not in range(7) for day in self.weekdays):
            raise RotaError("A need has weekdays from 0 to 6")
        if self.start == self.end:
            raise RotaError("A need cannot start and end at the same time")
        if self.count < 1:
            raise RotaError("A need is for at least one person")

    @property
    def minutes(self):
        return (self.end - self.start) % DAY_MINUTES


@dataclass(frozen=True)
class Gap:
    day: date
    start: int
    end: int
    role: str
    missing: int

    def describe(self):
        who = f"{self.missing} {self.role}{'s' if self.missing > 1 else ''}"
        return f"{self.day.isoformat()} {show_time(self.start)}-{show_time(self.end)}: {who} missing"


def gaps(schedule, needs, week):
    """Every stretch of time with too few people. Open shifts do not count as people."""
    found = []
    shifts = [shift for shift in schedule.shifts() if not shift.is_open]
    for day in week_days(week):
        for need in needs:
            if day.weekday() in need.weekdays:
                found.extend(_gaps_on(day, need, [shift for shift in shifts if shift.role == need.role]))
    return sorted(found, key=lambda gap: (gap.day, gap.start, gap.role))


def _gaps_on(day, need, shifts):
    first, last = at(day, need.start), at(day, need.start + need.minutes)
    edges = {first, last}
    for shift in shifts:
        edges.update(moment for moment in (shift.start_at, shift.end_at) if first < moment < last)
    edges = sorted(edges)
    found = []
    for start, end in zip(edges, edges[1:]):
        here = sum(1 for shift in shifts if shift.start_at <= start and shift.end_at >= end)
        missing = need.count - here
        if missing <= 0:
            continue
        gap = Gap(day, start.hour * 60 + start.minute, end.hour * 60 + end.minute, need.role, missing)
        # Two stretches with the same number missing are one gap.
        if found and found[-1].end == gap.start and found[-1].missing == missing:
            gap = Gap(day, found.pop().start, gap.end, need.role, missing)
        found.append(gap)
    return found

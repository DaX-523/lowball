from dataclasses import dataclass, field, replace
from datetime import date

from rota.errors import RotaError
from rota.timeutil import DAY_MINUTES, at, show_time

ROLES = ("cook", "waiter", "bar", "host")


@dataclass(frozen=True)
class Person:
    name: str
    #: Cents for one hour, without any extra.
    rate: int
    roles: tuple = ("waiter",)
    #: Contract hours in one week. More is allowed, but it gets a warning.
    hours: int = 38
    email: str = ""
    #: Under 18 there are stricter rules.
    minor: bool = False

    def __post_init__(self):
        if not self.name.strip():
            raise RotaError("A person needs a name")
        if self.rate <= 0:
            raise RotaError(f"{self.name} needs a rate above 0")
        unknown = [role for role in self.roles if role not in ROLES]
        if unknown or not self.roles:
            raise RotaError(f"{self.name} has no role that we know: {', '.join(unknown) or 'none'}")


@dataclass(frozen=True)
class Shift:
    id: int
    #: None while nobody has taken it.
    person: str | None
    #: The day it starts on.
    day: date
    #: Minutes since midnight. If `end` is not later than `start`, the shift ends on the next day.
    start: int
    end: int
    role: str
    note: str = field(default="")
    #: Nobody is paid for these.
    break_minutes: int = 0

    def __post_init__(self):
        for name in ("start", "end"):
            if not 0 <= getattr(self, name) < DAY_MINUTES:
                raise RotaError(f"{getattr(self, name)} is not a time of day")
        if self.start == self.end:
            raise RotaError("A shift cannot start and end at the same time")
        if self.role not in ROLES:
            raise RotaError(f"There is no role {self.role}")
        if not 0 <= self.break_minutes < self.minutes:
            raise RotaError(f"A break of {self.break_minutes} minutes does not fit into this shift")

    @property
    def minutes(self):
        """How long it is. A shift from 22:00 to 06:00 has 480 minutes."""
        return (self.end - self.start) % DAY_MINUTES

    @property
    def paid_minutes(self):
        return self.minutes - self.break_minutes

    @property
    def start_at(self):
        return at(self.day, self.start)

    @property
    def end_at(self):
        return at(self.day, self.start + self.minutes)

    @property
    def is_open(self):
        return self.person is None

    def overlaps(self, other):
        """Whether they share at least one minute. One can start when the other one ends."""
        return self.start_at < other.end_at and other.start_at < self.end_at

    def given_to(self, person):
        return replace(self, person=person)

    def describe(self):
        return f"{self.day.isoformat()} {show_time(self.start)}-{show_time(self.end)} {self.role}"

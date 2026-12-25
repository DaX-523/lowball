from dataclasses import dataclass
from datetime import date

from rota.errors import RotaError

KINDS = ("holiday", "sick", "training")


@dataclass(frozen=True)
class Absence:
    person: str
    first: date
    #: The last day is part of it.
    last: date
    kind: str = "holiday"

    def __post_init__(self):
        if self.last < self.first:
            raise RotaError("An absence cannot end before it starts")
        if self.kind not in KINDS:
            raise RotaError(f"There is no kind of absence called {self.kind}")

    def covers(self, day):
        return self.first <= day <= self.last

    @property
    def days(self):
        return (self.last - self.first).days + 1


class Absences:
    def __init__(self, entries=()):
        self._entries = list(entries)

    def add(self, absence):
        clash = next((entry for entry in self.of(absence.person) if entry.first <= absence.last and absence.first <= entry.last), None)
        if clash:
            raise RotaError(f"{absence.person} is away from {clash.first} to {clash.last} already")
        self._entries.append(absence)

    def of(self, person):
        return sorted((entry for entry in self._entries if entry.person == person), key=lambda entry: entry.first)

    def on(self, person, day):
        """The absence of a person on this day, or None."""
        return next((entry for entry in self.of(person) if entry.covers(day)), None)

    def days_taken(self, person, year, kind="holiday"):
        """How many days of this kind fall into a year. Sundays do not count."""
        return sum(
            1
            for entry in self.of(person)
            if entry.kind == kind
            for offset in range(entry.days)
            if (day := date.fromordinal(entry.first.toordinal() + offset)).year == year and day.weekday() != 6
        )

    def __iter__(self):
        return iter(sorted(self._entries, key=lambda entry: (entry.first, entry.person)))

    def __len__(self):
        return len(self._entries)

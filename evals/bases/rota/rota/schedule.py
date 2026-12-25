from dataclasses import replace

from rota.absences import Absences
from rota.errors import NotAllowed, NotFound, RotaError
from rota.model import Shift
from rota.rules import blocking, check
from rota.timeutil import monday_of


class Schedule:
    """Everybody and every shift. `listeners` hear about each change as (what, before, after)."""

    def __init__(self, people=(), shifts=(), absences=()):
        self._people = {person.name: person for person in people}
        self._shifts = {shift.id: shift for shift in shifts}
        self.absences = absences if isinstance(absences, Absences) else Absences(absences)
        self._next = max(self._shifts, default=0) + 1
        self.listeners = []

    # ---------------------------------------------------------------- people

    @property
    def people(self):
        return sorted(self._people.values(), key=lambda person: person.name)

    def person(self, name):
        if name not in self._people:
            raise NotFound("person", name)
        return self._people[name]

    def add_person(self, person):
        if person.name in self._people:
            raise RotaError(f"{person.name} is in the team already")
        self._people[person.name] = person

    def remove_person(self, name):
        """Their shifts stay, but nobody has them any more."""
        self.person(name)
        for shift in self.shifts_of(name):
            self._put("open", shift.given_to(None))
        del self._people[name]

    # ---------------------------------------------------------------- shifts

    def shift(self, shift_id):
        if shift_id not in self._shifts:
            raise NotFound("shift", shift_id)
        return self._shifts[shift_id]

    def shifts(self, week=None, day=None):
        """In the order in which they start. `week` is any day of that week."""
        found = self._shifts.values()
        if week is not None:
            found = [shift for shift in found if monday_of(shift.day) == monday_of(week)]
        if day is not None:
            found = [shift for shift in found if shift.day == day]
        return sorted(found, key=lambda shift: (shift.start_at, shift.id))

    def shifts_of(self, name, week=None):
        return [shift for shift in self.shifts(week=week) if shift.person == name]

    def open_shifts(self, week=None):
        return [shift for shift in self.shifts(week=week) if shift.is_open]

    def problems(self, shift):
        """What is wrong with a shift, as it is or as it would be."""
        if shift.is_open:
            return []
        others = [other for other in self.shifts_of(shift.person) if other.id != shift.id]
        return check(shift, self.person(shift.person), others, self.absences)

    def add(self, day, start, end, role, person=None, note="", **extra):
        """Returns the new shift and its warnings. Raises NotAllowed if a rule says no."""
        shift = Shift(id=self._next, person=person, day=day, start=start, end=end, role=role, note=note, **extra)
        warnings = self._allow(shift)
        self._next += 1
        self._put("add", shift)
        return shift, warnings

    def assign(self, shift_id, name):
        shift = self.shift(shift_id).given_to(name)
        warnings = self._allow(shift)
        self._put("assign", shift)
        return shift, warnings

    def move(self, shift_id, **changes):
        """Changes the day, the times or the role."""
        shift = replace(self.shift(shift_id), **changes)
        warnings = self._allow(shift)
        self._put("move", shift)
        return shift, warnings

    def swap(self, first_id, second_id):
        """Two people take over each other's shift. Both have to be allowed, or nothing changes."""
        first, second = self.shift(first_id), self.shift(second_id)
        if first.is_open or second.is_open:
            raise RotaError("Only shifts that somebody has can be swapped")
        before = dict(self._shifts)
        self._shifts[first.id] = first.given_to(second.person)
        self._shifts[second.id] = second.given_to(first.person)
        after = [self._shifts[first.id], self._shifts[second.id]]
        problems = [problem for shift in after for problem in self.problems(shift)]
        self._shifts = before
        if blocking(problems):
            raise NotAllowed(blocking(problems))
        for shift in after:
            self._put("swap", shift)
        return problems

    def remove(self, shift_id):
        shift = self.shift(shift_id)
        del self._shifts[shift_id]
        self._tell("remove", shift, None)
        return shift

    def _allow(self, shift):
        problems = self.problems(shift)
        if blocking(problems):
            raise NotAllowed(blocking(problems))
        return problems

    def _put(self, what, shift):
        before = self._shifts.get(shift.id)
        self._shifts[shift.id] = shift
        self._tell(what, before, shift)

    def _tell(self, what, before, after):
        for listener in self.listeners:
            listener(what, before, after)

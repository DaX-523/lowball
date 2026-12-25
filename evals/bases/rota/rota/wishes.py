"""When people would like to work, and when they would rather not. A wish is not a rule: the plan can go against it."""
from dataclasses import dataclass

from rota.errors import RotaError
from rota.timeutil import at, show_time

LIKES = 1
DISLIKES = -1
_DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


@dataclass(frozen=True)
class Wish:
    person: str
    #: Monday is 0.
    weekday: int
    start: int
    end: int
    #: LIKES or DISLIKES.
    mood: int

    def __post_init__(self):
        if self.weekday not in range(7):
            raise RotaError("A weekday is a number from 0 to 6")
        if not 0 <= self.start < self.end <= 24 * 60:
            raise RotaError("A wish starts and ends on the same day")
        if self.mood not in (LIKES, DISLIKES):
            raise RotaError("A wish is for or against something")

    def describe(self):
        verb = "likes to work" if self.mood == LIKES else "would rather not work"
        return f"{self.person} {verb} on {_DAYS[self.weekday]} from {show_time(self.start)} to {'24:00' if self.end == 24 * 60 else show_time(self.end)}"

    def minutes_in(self, shift):
        """How many minutes of a shift this wish is about."""
        total = 0
        for day in {shift.day, shift.end_at.date()}:
            if day.weekday() == self.weekday:
                first = max(shift.start_at, at(day, self.start))
                last = min(shift.end_at, at(day, self.end))
                total += max(0, int((last - first).total_seconds()) // 60)
        return total


def score(shift, wishes):
    """From -1, all of it against the wishes of the person, to 1, all of it as they like it."""
    if shift.is_open:
        return 0.0
    mine = [wish for wish in wishes if wish.person == shift.person]
    return max(-1.0, min(1.0, sum(wish.mood * wish.minutes_in(shift) for wish in mine) / shift.minutes))


def against(schedule, wishes, week):
    """Every shift of the week that goes against a wish, the worst one first, with the reason."""
    found = []
    for shift in schedule.shifts(week=week):
        value = score(shift, wishes)
        if value < 0:
            worst = max((wish for wish in wishes if wish.person == shift.person and wish.mood == DISLIKES), key=lambda wish: wish.minutes_in(shift))
            found.append((value, shift, worst.describe()))
    return [(shift, reason) for _value, shift, reason in sorted(found, key=lambda entry: (entry[0], entry[1].id))]

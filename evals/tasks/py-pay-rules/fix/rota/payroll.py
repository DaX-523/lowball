"""What people get paid. Late hours, Sundays and public holidays pay more."""
from collections import defaultdict
from dataclasses import dataclass
from datetime import timedelta

from rota.rates import best


@dataclass(frozen=True)
class Payslip:
    person: str
    minutes: int
    #: Cents for all hours at the normal rate.
    base: int
    #: Cents on top, for late hours, Sundays and holidays.
    extra: int

    @property
    def total(self):
        return self.base + self.extra


def extra_percent(moment):
    """What the minute that starts now pays on top, in percent."""
    rule = best(moment)
    return rule.percent if rule else 0


def minutes_by_percent(shift):
    """How many minutes of a shift pay how much on top."""
    found = defaultdict(int)
    for offset in range(shift.minutes):
        found[extra_percent(shift.start_at + timedelta(minutes=offset))] += 1
    return dict(found)


def pay_for(shift, rate):
    """Cents at the normal rate, and cents on top. Half a cent goes up."""
    base = _round(shift.minutes * rate, 60)
    extra = _round(sum(minutes * percent for percent, minutes in minutes_by_percent(shift).items()) * rate, 60 * 100)
    return base, extra


def payslip(schedule, name, first, last):
    """For all shifts that start from `first` to `last`, both included."""
    rate = schedule.person(name).rate
    shifts = [shift for shift in schedule.shifts_of(name) if first <= shift.day <= last]
    pays = [pay_for(shift, rate) for shift in shifts]
    return Payslip(
        person=name,
        minutes=sum(shift.minutes for shift in shifts),
        base=sum(base for base, _extra in pays),
        extra=sum(extra for _base, extra in pays),
    )


def payroll(schedule, first, last):
    """One payslip for each person who worked."""
    slips = [payslip(schedule, person.name, first, last) for person in schedule.people]
    return [slip for slip in slips if slip.minutes > 0]


def _round(amount, by):
    return (2 * amount + by) // (2 * by)

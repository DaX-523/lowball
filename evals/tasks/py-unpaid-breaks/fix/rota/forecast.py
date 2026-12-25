"""What a week will cost, before anybody has worked."""
from datetime import timedelta

from rota.holidays import is_holiday
from rota.timeutil import week_days

#: Taxes and insurance that the employer pays on top of the wages, in percent.
OVERHEAD = 29


def _hour_factor(moment):
    """The normal rate is 100. Late hours, Sundays and holidays cost more."""
    if is_holiday(moment.date()):
        return 200
    if moment.weekday() == 6:
        return 150
    if moment.hour >= 22 or moment.hour < 6:
        return 140
    if moment.hour >= 18:
        return 120
    return 100


def shift_cost(shift, rate):
    """Cents for one shift, without the overhead. Half a cent goes up."""
    units = sum(_hour_factor(shift.start_at + timedelta(minutes=offset)) for offset in range(shift.minutes))
    units -= 100 * shift.break_minutes
    return (2 * units * rate + 6_000) // 12_000


def average_rate(schedule, role):
    """What an open shift will probably cost in an hour: the mean of everybody who could take it."""
    rates = [person.rate for person in schedule.people if role in person.roles]
    return round(sum(rates) / len(rates)) if rates else 0


def forecast(schedule, week):
    """Cost for each day of the week, the overhead included. Open shifts count too."""
    days = {day: 0 for day in week_days(week)}
    for shift in schedule.shifts(week=week):
        rate = average_rate(schedule, shift.role) if shift.is_open else schedule.person(shift.person).rate
        days[shift.day] += shift_cost(shift, rate)
    return {day: cost + _percent(cost, OVERHEAD) for day, cost in days.items()}


def over_budget(schedule, week, budget):
    """By how many cents the week is over its budget. 0 if it is not."""
    return max(0, sum(forecast(schedule, week).values()) - budget)


def _percent(amount, percent):
    return (2 * amount * percent + 100) // 200

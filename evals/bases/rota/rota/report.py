"""The week as text, for the wall in the kitchen and for the office."""
from datetime import timedelta

from rota.holidays import holiday_name, is_holiday
from rota.timeutil import show_hours, show_time, week_days

_DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
KINDS = ("normal", "evening", "night", "sunday", "holiday")


def kind_of(moment):
    """Why a minute costs more, or `normal`. If there are several reasons, the dearest one counts."""
    minute = moment.hour * 60 + moment.minute
    if is_holiday(moment.date()):
        return "holiday"
    if moment.weekday() == 6:
        return "sunday"
    if minute >= 22 * 60 or minute < 6 * 60:
        return "night"
    if minute >= 18 * 60:
        return "evening"
    return "normal"


def hours_by_kind(shifts):
    """Minutes of each kind, for all these shifts together."""
    total = dict.fromkeys(KINDS, 0)
    for shift in shifts:
        for offset in range(shift.minutes):
            total[kind_of(shift.start_at + timedelta(minutes=offset))] += 1
    return total


def week_table(schedule, week):
    """One line for each person, one column for each day."""
    days = week_days(week)
    head = ["", *(f"{name} {day.day}" for name, day in zip(_DAYS, days)), "Hours"]
    rows = [head]
    for person in schedule.people:
        shifts = schedule.shifts_of(person.name, week=week)
        cells = [" ".join(_cell(shift) for shift in shifts if shift.day == day) for day in days]
        rows.append([person.name, *cells, show_hours(sum(shift.minutes for shift in shifts))])
    unfilled = schedule.open_shifts(week=week)
    if unfilled:
        cells = [" ".join(_cell(shift) for shift in unfilled if shift.day == day) for day in days]
        rows.append(["(open)", *cells, show_hours(sum(shift.minutes for shift in unfilled))])
    names = [f"{day.isoformat()} is {holiday_name(day)}" for day in days if is_holiday(day)]
    return "\n".join([*_align(rows), *names])


def office_table(schedule, week):
    """Hours of each kind for everybody who works in this week."""
    rows = [["", *KINDS]]
    for person in schedule.people:
        shifts = schedule.shifts_of(person.name, week=week)
        if shifts:
            rows.append([person.name, *(show_hours(minutes) for minutes in hours_by_kind(shifts).values())])
    return "\n".join(_align(rows))


def _cell(shift):
    return f"{show_time(shift.start)}-{show_time(shift.end)}"


def _align(rows):
    widths = [max(len(row[column]) for row in rows) for column in range(len(rows[0]))]
    return ["  ".join(cell.ljust(width) for cell, width in zip(row, widths)).rstrip() for row in rows]

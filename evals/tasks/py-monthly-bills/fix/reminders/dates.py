from calendar import monthrange
from datetime import date, timedelta
from itertools import count

from reminders.reminder import Reminder

DAYS = {"day": 1, "week": 7}


def dates(reminder: Reminder, start: date, end: date) -> list[date]:
    """The days on which the reminder comes, from `start` to `end`, both included."""
    if reminder.until:
        end = min(end, reminder.until)
    found = []
    for n in count():
        day = _nth(reminder, n * reminder.interval)
        if day > end:
            return found
        if day >= start:
            found.append(day)


def _nth(reminder: Reminder, n: int) -> date:
    """Always counted from the first date. From the date before, 31 January would end up as the 28th for good."""
    if reminder.every == "month":
        return _add_months(reminder.first, n)
    return reminder.first + timedelta(days=DAYS[reminder.every] * n)


def _add_months(first: date, months: int) -> date:
    year, month = divmod(first.year * 12 + first.month - 1 + months, 12)
    month += 1
    return date(year, month, min(first.day, monthrange(year, month)[1]))

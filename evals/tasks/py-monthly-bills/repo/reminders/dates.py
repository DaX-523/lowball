from datetime import date, timedelta

from reminders.reminder import Reminder

DAYS = {"day": 1, "week": 7}


def dates(reminder: Reminder, start: date, end: date) -> list[date]:
    """The days on which the reminder comes, from `start` to `end`, both included."""
    if reminder.until:
        end = min(end, reminder.until)
    step = timedelta(days=DAYS[reminder.every] * reminder.interval)
    day = reminder.first
    found = []
    while day <= end:
        if day >= start:
            found.append(day)
        day += step
    return found

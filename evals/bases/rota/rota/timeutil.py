import re
from datetime import date, datetime, time, timedelta

from rota.errors import RotaError

DAY_MINUTES = 24 * 60

_TIME = re.compile(r"([01]?\d|2[0-3]):([0-5]\d)")


def parse_time(text):
    """`"22:30"` becomes 1350. Midnight at the end of a day is also 0."""
    match = _TIME.fullmatch(text.strip())
    if text.strip() == "24:00":
        return 0
    if not match:
        raise RotaError(f'"{text}" is not a time. It looks like 09:30')
    return int(match[1]) * 60 + int(match[2])


def show_time(minutes):
    return f"{minutes // 60 % 24:02d}:{minutes % 60:02d}"


def parse_day(text):
    try:
        return date.fromisoformat(text.strip())
    except ValueError:
        raise RotaError(f'"{text}" is not a day. It looks like 2027-03-01') from None


def at(day, minutes):
    """The moment at this many minutes after the start of the day. It can be on a later day."""
    return datetime.combine(day, time()) + timedelta(minutes=minutes)


def monday_of(day):
    return day - timedelta(days=day.weekday())


def week_days(day):
    """The seven days of the week that this day is in."""
    monday = monday_of(day)
    return [monday + timedelta(days=offset) for offset in range(7)]


def show_hours(minutes):
    """450 becomes `7:30`."""
    return f"{'-' if minutes < 0 else ''}{abs(minutes) // 60}:{abs(minutes) % 60:02d}"


def show_money(cents):
    return f"{'-' if cents < 0 else ''}{abs(cents) // 100}.{abs(cents) % 100:02d}"

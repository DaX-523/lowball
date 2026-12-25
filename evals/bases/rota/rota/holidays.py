from datetime import date, timedelta
from functools import lru_cache

_FIXED = {
    (1, 1): "New Year",
    (1, 6): "Epiphany",
    (5, 1): "Labour Day",
    (8, 15): "Assumption",
    (10, 26): "National Day",
    (11, 1): "All Saints",
    (12, 8): "Immaculate Conception",
    (12, 25): "Christmas",
    (12, 26): "Saint Stephen",
}
_AFTER_EASTER = {1: "Easter Monday", 39: "Ascension", 50: "Whit Monday", 60: "Corpus Christi"}


def easter(year):
    """Easter Sunday, by the method of Gauss as Butcher wrote it down."""
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    g = (8 * b + 13) // 25
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    m = (32 + 2 * e + 2 * i - h - k) % 7
    n = (a + 11 * h + 22 * m) // 451
    month, day = divmod(h + m - 7 * n + 114, 31)
    return date(year, month, day + 1)


@lru_cache(maxsize=32)
def holidays_of(year):
    """All public holidays of a year, by day."""
    days = {date(year, month, day): name for (month, day), name in _FIXED.items()}
    for offset, name in _AFTER_EASTER.items():
        days[easter(year) + timedelta(days=offset)] = name
    return days


def holiday_name(day):
    """The name of the holiday, or None on a normal day."""
    return holidays_of(day.year).get(day)


def is_holiday(day):
    return holiday_name(day) is not None

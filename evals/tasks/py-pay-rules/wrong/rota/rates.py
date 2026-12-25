"""When a minute of work pays more, and how much. The payroll, the forecast and the report all use this list."""
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from rota.holidays import is_holiday


@dataclass(frozen=True)
class Rule:
    name: str
    #: On top of the normal rate. If several rules apply, only the highest one counts.
    percent: int
    applies: Callable[[datetime], bool]


RULES = [
    Rule("evening", 20, lambda moment: 18 <= moment.hour < 22),
    Rule("night", 40, lambda moment: moment.hour >= 22 or moment.hour < 6),
    Rule("sunday", 50, lambda moment: moment.weekday() == 6),
    Rule("holiday", 100, lambda moment: is_holiday(moment.date())),
]


def best(moment):
    """The rule with the highest percent for the minute that starts now, or None."""
    return max((rule for rule in RULES if rule.applies(moment)), key=lambda rule: rule.percent, default=None)

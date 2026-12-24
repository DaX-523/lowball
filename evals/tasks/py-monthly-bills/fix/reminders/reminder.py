from dataclasses import dataclass
from datetime import date

EVERY = ("day", "week", "month")


@dataclass(frozen=True)
class Reminder:
    title: str
    first: date
    every: str
    interval: int = 1
    until: date | None = None

    def __post_init__(self):
        if self.every not in EVERY:
            raise ValueError(f"every must be one of {', '.join(EVERY)}")
        if self.interval < 1:
            raise ValueError("interval must be at least 1")

from dataclasses import dataclass, replace
from datetime import datetime


class RoomTaken(Exception):
    pass


@dataclass(frozen=True)
class Booking:
    id: int
    title: str
    start: datetime
    end: datetime


class Room:
    def __init__(self, name: str):
        self.name = name
        self._bookings: dict[int, Booking] = {}
        self._next_id = 1

    def book(self, title: str, start: datetime, end: datetime) -> int:
        if end <= start:
            raise ValueError("A meeting must end after it starts")
        for other in self._bookings.values():
            if other.start <= start < other.end or other.start < end <= other.end:
                raise RoomTaken(f"{self.name} is taken by {other.title}")
        booking = Booking(self._next_id, title, start, end)
        self._bookings[booking.id] = booking
        self._next_id += 1
        return booking.id

    def move(self, booking_id: int, start: datetime, end: datetime) -> None:
        booking = self._bookings[booking_id]
        if end <= start:
            raise ValueError("A meeting must end after it starts")
        for other in self._bookings.values():
            if other.id == booking_id:
                continue
            if start >= other.start and end <= other.end:
                raise RoomTaken(f"{self.name} is taken by {other.title}")
        self._bookings[booking_id] = replace(booking, start=start, end=end)

    def cancel(self, booking_id: int) -> None:
        del self._bookings[booking_id]

    def schedule(self) -> list[Booking]:
        return sorted(self._bookings.values(), key=lambda booking: booking.start)

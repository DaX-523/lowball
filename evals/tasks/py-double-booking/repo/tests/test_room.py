from datetime import datetime

import pytest

from rooms.room import Room, RoomTaken


def at(hour):
    return datetime(2026, 5, 4, hour)


def test_refuses_a_meeting_inside_another():
    room = Room("Big room")
    room.book("Planning", at(9), at(12))
    with pytest.raises(RoomTaken, match="Big room is taken by Planning"):
        room.book("Call", at(10), at(11))


def test_meetings_can_follow_each_other():
    room = Room("Big room")
    room.book("One", at(10), at(11))
    room.book("Two", at(11), at(12))
    room.book("Zero", at(9), at(10))
    assert [booking.title for booking in room.schedule()] == ["Zero", "One", "Two"]


def test_moves_a_meeting():
    room = Room("Big room")
    first = room.book("One", at(10), at(11))
    room.move(first, at(14), at(15))
    assert room.schedule()[0].start == at(14)

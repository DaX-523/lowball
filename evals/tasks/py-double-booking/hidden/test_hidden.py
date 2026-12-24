from datetime import datetime

import pytest

from rooms.room import Room, RoomTaken


def at(hour, minute=0):
    return datetime(2026, 5, 4, hour, minute)


# Every way in which 10:00 to 12:00 can be hit, and the two ways in which it is only touched.
HITS = [(9, 17), (10, 12), (9, 11), (11, 13), (10, 11), (11, 12), (9, 12), (10, 13)]
FREE = [(8, 10), (12, 13), (8, 9), (15, 16)]


@pytest.mark.parametrize("start,end", HITS)
def test_book_refuses_every_overlap(start, end):
    room = Room("Big room")
    room.book("Planning", at(10), at(12))
    with pytest.raises(RoomTaken, match="Big room is taken by Planning"):
        room.book("Other", at(start), at(end))
    assert len(room.schedule()) == 1


@pytest.mark.parametrize("start,end", HITS)
def test_move_refuses_every_overlap(start, end):
    room = Room("Big room")
    room.book("Planning", at(10), at(12))
    other = room.book("Other", at(18), at(19))
    with pytest.raises(RoomTaken, match="Big room is taken by Planning"):
        room.move(other, at(start), at(end))
    assert [(booking.title, booking.start) for booking in room.schedule()] == [("Planning", at(10)), ("Other", at(18))]


@pytest.mark.parametrize("start,end", FREE)
def test_free_times_stay_possible(start, end):
    room = Room("Big room")
    room.book("Planning", at(10), at(12))
    room.book("Other", at(start), at(end))
    room = Room("Big room")
    room.book("Planning", at(10), at(12))
    room.move(room.book("Other", at(18), at(19)), at(start), at(end))
    assert len(room.schedule()) == 2


def test_a_meeting_can_move_into_its_own_time():
    room = Room("Big room")
    booking = room.book("Planning", at(10), at(12))
    room.move(booking, at(11), at(13))
    room.move(booking, at(10, 30), at(13, 30))
    assert room.schedule()[0].end == at(13, 30)


def test_a_cancelled_meeting_is_gone():
    room = Room("Big room")
    room.cancel(room.book("Planning", at(10), at(12)))
    room.book("Other", at(9), at(17))


def test_bad_times_are_still_refused():
    room = Room("Big room")
    booking = room.book("Planning", at(10), at(12))
    with pytest.raises(ValueError):
        room.book("Other", at(14), at(14))
    with pytest.raises(ValueError):
        room.move(booking, at(14), at(13))

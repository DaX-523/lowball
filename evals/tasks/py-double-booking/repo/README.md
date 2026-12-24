# Room bookings

`Room.book(title, start, end)` gives back a booking id. `Room.move(id, start, end)` changes the time of a booking. Both raise `RoomTaken` if the room is not free, and then nothing changes.

Run the tests with `python3 -m pytest -q`.

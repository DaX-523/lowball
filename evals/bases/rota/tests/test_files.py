import json
from dataclasses import fields, replace

import pytest

from rota.absences import Absence
from rota.calendar_export import calendar
from rota.cli import main, run
from rota.csvio import COLUMNS, export_shifts, import_shifts
from rota.errors import RotaError
from rota.model import Shift
from rota.schedule import Schedule
from rota.store import SHIFT_FIELDS, load, save
from rota.swaps import Swaps
from tests.helpers import MONDAY, SUNDAY, TUESDAY, empty, put, team

OLD_FILE = {
    "version": 1,
    "people": [{"name": "Bo", "rate": 1500, "roles": ["waiter"], "hours": 38, "email": "", "minor": False}],
    "shifts": [{"id": 4, "person": "Bo", "day": "2027-03-08", "start": "09:00", "end": "17:30", "role": "waiter"}],
    "absences": [],
}


def unusual(field):
    """A value that is not the default, so that a field nobody saves cannot hide."""
    known = {"id": 7, "person": "Bo", "day": TUESDAY, "start": 600, "end": 900, "role": "bar", "note": "Keys, please"}
    return known.get(field.name, 25)


def full_shift():
    return Shift(**{field.name: unusual(field) for field in fields(Shift)})


def test_loads_what_was_saved():
    schedule = empty()
    mine, theirs = put(schedule, MONDAY, "10:00", "14:00", "Bo", note="Grüße"), put(schedule, TUESDAY, "10:00", "14:00", "Cleo")
    schedule.absences.add(Absence("Ada", SUNDAY, SUNDAY, "training"))
    swaps = Swaps(schedule)
    swaps.ask(mine.id, theirs.id)
    text = save(schedule, swaps)
    again, swaps_again = load(text)
    assert again.shifts() == schedule.shifts()
    assert again.people == schedule.people
    assert list(again.absences) == list(schedule.absences)
    assert list(swaps_again) == list(swaps)
    assert save(again, swaps_again) == text
    assert put(again, SUNDAY, "10:00", "12:00").id == 3


def test_saves_every_field_of_a_shift():
    shift = full_shift()
    again, _swaps = load(save(Schedule(team(), [shift])))
    assert again.shifts() == [shift]
    assert set(SHIFT_FIELDS) == {field.name for field in fields(Shift)}


def test_reads_files_of_version_1():
    schedule, swaps = load(json.dumps(OLD_FILE))
    assert schedule.shift(4).minutes == 510
    assert schedule.shift(4).note == ""
    assert list(swaps) == []


def test_refuses_files_that_it_does_not_know():
    for text in ("hello", "[]", '{"version": 99}', '{"people": []}'):
        with pytest.raises(RotaError):
            load(text)


def test_every_field_of_a_shift_has_a_column():
    assert [field for _title, field, _write, _read in COLUMNS] == [field.name for field in fields(Shift)]
    shift = full_shift()
    schedule = Schedule(team())
    [again] = import_shifts(schedule, export_shifts([shift]))
    assert again == replace(shift, id=again.id)


def test_a_file_can_leave_columns_out():
    schedule = empty()
    [shift] = import_shifts(schedule, "Day, From, To, Role\n2027-03-08, 09:00, 17:00, Waiter\n")
    assert (shift.person, shift.start, shift.role, shift.note) == (None, 540, "waiter", "")


def test_an_import_adds_all_rows_or_none():
    schedule = empty()
    rows = "Name,Day,From,To,Role\nBo,2027-03-08,09:00,17:00,waiter\nBo,2027-03-08,16:00,18:00,waiter\n"
    with pytest.raises(RotaError, match="^Line 3: Bo works at that time already"):
        import_shifts(schedule, rows)
    assert schedule.shifts() == []
    for text in ("", "Name,Day\nBo,2027-03-08\n", "Day,From,To,Role\n2027-03-08,9,17:00,waiter\n", "Day,From,To,Role\n2027-03-08,09:00,17:00,pilot\n"):
        with pytest.raises(RotaError):
            import_shifts(schedule, text)


def test_a_calendar_for_the_phone():
    schedule = empty()
    put(schedule, MONDAY, "09:00", "17:30", "Bo", note="Door code 12; ask Ada, or Cleo if the kitchen is closed on that day")
    text = calendar(schedule.shifts_of("Bo"), "Bo")
    lines = text.split("\r\n")
    assert "DTSTART:20270308T090000" in lines and "DTEND:20270308T173000" in lines
    assert "SUMMARY:Work (waiter)" in lines
    assert all(len(line.encode()) <= 75 for line in lines)
    assert "Door code 12\\; ask Ada\\, or Cleo" in text.replace("\r\n ", "")


def test_the_command_line(tmp_path, capsys):
    schedule = empty()
    put(schedule, MONDAY, "09:00", "17:00", "Bo")
    put(schedule, TUESDAY, "10:00", "12:00", role="cook")
    text, changed = run(schedule, ["pay", "2027-03-08", "2027-03-14"])
    assert (text.split(), changed) == (["Bo", "8:00", "120.00"], False)
    assert run(schedule, ["cost", "2027-03-10"])[0].splitlines()[-1].split() == ["Together", "201.24"]
    assert run(schedule, ["nonsense"])[0].startswith("Use it like this")
    file = tmp_path / "team.json"
    file.write_text(save(schedule), encoding="utf-8")
    assert main([str(file), "fill", "2027-03-08"]) == 0
    assert capsys.readouterr().out == "Every shift has somebody\n"
    assert load(file.read_text(encoding="utf-8"))[0].shift(2).person == "Ada"
    assert main([str(file), "week", "soon"]) == 1
    assert "is not a day" in capsys.readouterr().err

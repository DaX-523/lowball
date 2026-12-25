"""One JSON file with everything. Old files are brought up to date when they are read."""
import json
from datetime import date

from rota.absences import Absence
from rota.errors import RotaError
from rota.model import Person, Shift
from rota.schedule import Schedule
from rota.swaps import Swap, Swaps
from rota.timeutil import parse_time

VERSION = 3

#: What the file has for each shift. The tablet in the kitchen reads it too, so nothing else may be in there.
SHIFT_FIELDS = ("id", "person", "day", "start", "end", "role", "note", "break_minutes")


def save(schedule, swaps=()):
    data = {
        "version": VERSION,
        "people": [
            {"name": person.name, "rate": person.rate, "roles": list(person.roles), "hours": person.hours, "email": person.email, "minor": person.minor}
            for person in schedule.people
        ],
        "shifts": [{name: _plain(getattr(shift, name)) for name in SHIFT_FIELDS} for shift in schedule.shifts()],
        "absences": [
            {"person": entry.person, "first": entry.first.isoformat(), "last": entry.last.isoformat(), "kind": entry.kind} for entry in schedule.absences
        ],
        "swaps": [
            {"id": swap.id, "offered": swap.offered, "wanted": swap.wanted, "asked_by": swap.asked_by, "asked_of": swap.asked_of, "state": swap.state, "why": swap.why}
            for swap in swaps
        ],
    }
    return json.dumps(data, indent=1, ensure_ascii=False) + "\n"


def load(text):
    """Returns the schedule and its swaps."""
    try:
        data = json.loads(text)
    except ValueError:
        raise RotaError("This file is not JSON") from None
    data = upgrade(data)
    people = [Person(**{**entry, "roles": tuple(entry["roles"])}) for entry in data["people"]]
    shifts = [Shift(**{**{name: entry[name] for name in SHIFT_FIELDS}, "day": date.fromisoformat(entry["day"])}) for entry in data["shifts"]]
    absences = [Absence(entry["person"], date.fromisoformat(entry["first"]), date.fromisoformat(entry["last"]), entry["kind"]) for entry in data["absences"]]
    schedule = Schedule(people, shifts, absences)
    return schedule, Swaps(schedule, [Swap(**entry) for entry in data["swaps"]])


def upgrade(data):
    """Takes a file step by step to the newest version."""
    version = data.get("version") if isinstance(data, dict) else None
    if version not in range(1, VERSION + 1):
        raise RotaError(f"This file has version {version}, and we know versions 1 to {VERSION}")
    for step in range(version, VERSION):
        data = _STEPS[step](data)
    return data


def _from_1(data):
    """Version 1 had times as text, and neither notes nor swaps."""
    shifts = [{**shift, "start": parse_time(shift["start"]), "end": parse_time(shift["end"]), "note": ""} for shift in data["shifts"]]
    return {**data, "version": 2, "shifts": shifts, "swaps": []}


def _from_2(data):
    """Version 2 had no breaks."""
    return {**data, "version": 3, "shifts": [{**shift, "break_minutes": 0} for shift in data["shifts"]]}


_STEPS = {1: _from_1, 2: _from_2}


def _plain(value):
    return value.isoformat() if isinstance(value, date) else value

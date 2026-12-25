"""Shifts as CSV, for people who plan in a spreadsheet."""
import csv
import io

from rota.errors import RotaError
from rota.model import ROLES
from rota.timeutil import parse_day, parse_time, show_time

#: Title of the column, field of the shift, how to write it, and how to read it.
COLUMNS = (
    ("Id", "id", str, int),
    ("Name", "person", lambda name: name or "", lambda text: text or None),
    ("Day", "day", lambda day: day.isoformat(), parse_day),
    ("From", "start", show_time, parse_time),
    ("To", "end", show_time, parse_time),
    ("Role", "role", str, lambda text: _role(text)),
    ("Note", "note", str, str),
    ("Break", "break_minutes", str, lambda text: _minutes(text)),
)
#: A file can leave these out.
OPTIONAL = ("Id", "Name", "Note", "Break")


def export_shifts(shifts):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow([title for title, *_rest in COLUMNS])
    for shift in shifts:
        writer.writerow([write(getattr(shift, field)) for _title, field, write, _read in COLUMNS])
    return out.getvalue()


def import_shifts(schedule, text):
    """Adds every row as a new shift, or none at all. Returns the new shifts."""
    rows = list(csv.DictReader(io.StringIO(text), skipinitialspace=True))
    if not rows:
        raise RotaError("The file has no shifts")
    missing = [title for title, *_rest in COLUMNS if title not in rows[0] and title not in OPTIONAL]
    if missing:
        raise RotaError(f"The file has no column {', '.join(missing)}")
    added = []
    try:
        for number, row in enumerate(rows, start=2):
            try:
                shift, _warnings = schedule.add(**_read_row(row))
            except RotaError as error:
                raise RotaError(f"Line {number}: {error}") from error
            added.append(shift)
    except RotaError:
        for shift in added:
            schedule.remove(shift.id)
        raise
    return added


def _read_row(row):
    """The schedule gives out the ids, so the one in the file does not matter."""
    values = {}
    for title, field, _write, read in COLUMNS:
        text = (row.get(title) or "").strip()
        if field != "id" and (text or title not in OPTIONAL):
            values[field] = read(text)
    return values


def _minutes(text):
    if not text.isdecimal():
        raise RotaError(f'"{text}" is not a number of minutes')
    return int(text)


def _role(text):
    role = text.lower()
    if role not in ROLES:
        raise RotaError(f'There is no role "{text}"')
    return role

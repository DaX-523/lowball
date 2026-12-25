"""Shifts for the calendar on a phone, in the format of RFC 5545."""
from rota.holidays import holiday_name
from rota.timeutil import at

_ESCAPES = str.maketrans({"\\": "\\\\", ";": "\\;", ",": "\\,", "\n": "\\n"})


def _stamp(moment):
    """Local time without a zone: the shift is at that time wherever the phone is."""
    return moment.strftime("%Y%m%dT%H%M%S")


def _fold(line):
    """A line has 75 bytes at most. The next one starts with a space."""
    raw = line.encode()
    if len(raw) <= 75:
        return line
    parts, limit = [], 75
    while raw:
        cut = min(limit, len(raw))
        while cut < len(raw) and raw[cut] & 0xC0 == 0x80:
            cut -= 1  # Not in the middle of a letter.
        parts.append(raw[:cut].decode())
        raw, limit = raw[cut:], 74
    return "\r\n ".join(parts)


def event(shift):
    lines = [
        "BEGIN:VEVENT",
        f"UID:shift-{shift.id}@rota",
        f"DTSTART:{_stamp(shift.start_at)}",
        f"DTEND:{_stamp(at(shift.day, shift.end))}",
        f"SUMMARY:{f'Work ({shift.role})'.translate(_ESCAPES)}",
    ]
    details = [text for text in (shift.note, holiday_name(shift.day)) if text]
    if details:
        lines.append(f"DESCRIPTION:{' - '.join(details).translate(_ESCAPES)}")
    return [*lines, "END:VEVENT"]


def calendar(shifts, name):
    """The whole file for one person."""
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//rota//EN", f"X-WR-CALNAME:{name.translate(_ESCAPES)}"]
    for shift in shifts:
        lines.extend(event(shift))
    lines.append("END:VCALENDAR")
    return "".join(f"{_fold(line)}\r\n" for line in lines)

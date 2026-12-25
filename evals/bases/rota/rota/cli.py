import sys
from pathlib import Path

from rota.calendar_export import calendar
from rota.csvio import export_shifts, import_shifts
from rota.errors import RotaError
from rota.forecast import forecast
from rota.payroll import payroll
from rota.planner import fill
from rota.report import office_table, week_table
from rota.store import load, save
from rota.timeutil import parse_day, show_hours, show_money

HELP = """Use it like this: rota <file> <command>

  week <day>              the plan of that week
  office <day>            hours of each kind in that week
  cost <day>              what that week will cost
  pay <first> <last>      what everybody gets paid for these days
  fill <day>              gives the open shifts of that week to people
  calendar <name>         all shifts of a person, for a phone
  export                  all shifts as CSV
  import <file.csv>       adds the shifts in a CSV file"""


def run(schedule, args, read_file=lambda name: Path(name).read_text(encoding="utf-8")):
    """Runs one command. Returns what to print, and whether the schedule has changed."""
    match args:
        case ["week", day]:
            return week_table(schedule, parse_day(day)), False
        case ["office", day]:
            return office_table(schedule, parse_day(day)), False
        case ["cost", day]:
            costs = forecast(schedule, parse_day(day))
            lines = [f"{day.isoformat()} {show_money(cost):>10}" for day, cost in costs.items()]
            return "\n".join([*lines, f"{'Together':10} {show_money(sum(costs.values())):>10}"]), False
        case ["pay", first, last]:
            slips = payroll(schedule, parse_day(first), parse_day(last))
            return "\n".join(f"{slip.person:12} {show_hours(slip.minutes):>7} {show_money(slip.total):>10}" for slip in slips), False
        case ["fill", day]:
            left = fill(schedule, parse_day(day))
            return "\n".join(f"Still open: {shift.describe()}" for shift in left) or "Every shift has somebody", True
        case ["calendar", name]:
            return calendar(schedule.shifts_of(schedule.person(name).name), name), False
        case ["export"]:
            return export_shifts(schedule.shifts()), False
        case ["import", file]:
            return f"{len(import_shifts(schedule, read_file(file)))} new shifts", True
        case _:
            return HELP, False


def main(argv):
    if len(argv) < 2:
        print(HELP)
        return 1
    file = Path(argv[0])
    try:
        schedule, swaps = load(file.read_text(encoding="utf-8"))
        text, changed = run(schedule, argv[1:])
        if changed:
            file.write_text(save(schedule, swaps), encoding="utf-8")
        print(text)
        return 0
    except (RotaError, OSError) as error:
        print(error, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

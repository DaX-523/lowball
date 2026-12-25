"""Makes a first draft of a plan. It is quick and simple, and a person corrects it afterwards."""
from rota.errors import NotAllowed
from rota.payroll import pay_for


def candidates(schedule, shift):
    """Everybody who may take this shift, the best one first: few hours so far, and then the lower cost."""
    found = []
    for person in schedule.people:
        mine = shift.given_to(person.name)
        problems = schedule.problems(mine)
        if any(not problem.warning for problem in problems):
            continue
        worked = sum(other.minutes for other in schedule.shifts_of(person.name, week=shift.day))
        # Somebody who is over their contract comes last.
        found.append((bool(problems), worked / (person.hours * 60), sum(pay_for(shift, person.rate)), person.name))
    return [name for *_order, name in sorted(found)]


def fill(schedule, week):
    """Gives each open shift of the week to the best person. Returns what is still open."""
    left = []
    # The hardest shifts go first: the fewer people can take one, the earlier it is given away.
    for shift in sorted(schedule.open_shifts(week=week), key=lambda entry: (len(candidates(schedule, entry)), entry.start_at)):
        names = candidates(schedule, shift)
        try:
            if names:
                schedule.assign(shift.id, names[0])
                continue
        except NotAllowed:
            pass
        left.append(shift)
    return left


def copy_week(schedule, source, target):
    """The same shifts in another week, all of them open. Returns the new ones."""
    offset = target - source
    copied = []
    for shift in schedule.shifts(week=source):
        new, _warnings = schedule.add(shift.day + offset, shift.start, shift.end, shift.role, note=shift.note, break_minutes=shift.break_minutes)
        copied.append(new)
    return copied

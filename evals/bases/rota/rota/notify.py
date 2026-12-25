"""Tells people about changes to their shifts. `send` gets the name of a person and a text."""


class Notifier:
    def __init__(self, schedule, send):
        self._send = send
        schedule.listeners.append(self._changed)

    def _changed(self, what, before, after):
        old = before.person if before else None
        new = after.person if after else None
        if old and old != new:
            self._send(old, f"You do not work this shift any more: {before.describe()}")
        if new and old != new:
            self._send(new, f"You have a new shift: {after.describe()}{_note(after)}")
        if new and old == new and _seen(before) != _seen(after):
            self._send(new, f"Your shift has changed. It was {before.describe()}, and now it is {after.describe()}{_note(after)}")


def _seen(shift):
    """What a person has to know about a shift."""
    return shift.day, shift.start, shift.end, shift.role


def _note(shift):
    return f" ({shift.note})" if shift.note else ""


class Outbox:
    """Collects the texts, and joins several for one person into one message."""

    def __init__(self):
        self._texts = {}

    def __call__(self, name, text):
        self._texts.setdefault(name, []).append(text)

    def flush(self):
        """One message for each person, by name. After this the outbox is empty."""
        messages = {name: f"Hello {name},\n\n" + "\n".join(f"- {text}" for text in texts) for name, texts in sorted(self._texts.items())}
        self._texts = {}
        return messages

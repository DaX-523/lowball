"""People ask each other to swap. The manager has the last word."""
from dataclasses import dataclass, replace

from rota.errors import NotAllowed, NotFound, RotaError

#: asked -> accepted -> approved. It can be refused at any time before that.
STATES = ("asked", "accepted", "approved", "refused")


@dataclass(frozen=True)
class Swap:
    id: int
    #: The shift that somebody wants to give away, and the one they want for it.
    offered: int
    wanted: int
    asked_by: str
    asked_of: str
    state: str = "asked"
    why: str = ""


class Swaps:
    def __init__(self, schedule, swaps=()):
        self._schedule = schedule
        self._swaps = {swap.id: swap for swap in swaps}

    def ask(self, offered_id, wanted_id):
        offered, wanted = self._schedule.shift(offered_id), self._schedule.shift(wanted_id)
        if offered.is_open or wanted.is_open:
            raise RotaError("Only shifts that somebody has can be swapped")
        if offered.person == wanted.person:
            raise RotaError("Both shifts belong to the same person")
        if any(swap.state in ("asked", "accepted") and {offered_id, wanted_id} & {swap.offered, swap.wanted} for swap in self):
            raise RotaError("One of these shifts is in another swap already")
        swap = Swap(max(self._swaps, default=0) + 1, offered_id, wanted_id, offered.person, wanted.person)
        self._swaps[swap.id] = swap
        return swap

    def accept(self, swap_id, name):
        swap = self._in_state(swap_id, "asked")
        if name != swap.asked_of:
            raise RotaError(f"Only {swap.asked_of} can accept this swap")
        return self._set(swap, state="accepted")

    def approve(self, swap_id):
        """Swaps the shifts. If a rule says no, the swap is refused with the reason."""
        swap = self._in_state(swap_id, "accepted")
        still = (self._schedule.shift(swap.offered).person, self._schedule.shift(swap.wanted).person)
        if still != (swap.asked_by, swap.asked_of):
            return self._set(swap, state="refused", why="One of the shifts belongs to somebody else now")
        try:
            self._schedule.swap(swap.offered, swap.wanted)
        except NotAllowed as error:
            return self._set(swap, state="refused", why=str(error))
        return self._set(swap, state="approved")

    def refuse(self, swap_id, why=""):
        swap = self.get(swap_id)
        if swap.state in ("approved", "refused"):
            raise RotaError(f"This swap is {swap.state} already")
        return self._set(swap, state="refused", why=why)

    def get(self, swap_id):
        if swap_id not in self._swaps:
            raise NotFound("swap", swap_id)
        return self._swaps[swap_id]

    def __iter__(self):
        return iter(sorted(self._swaps.values(), key=lambda swap: swap.id))

    def _in_state(self, swap_id, state):
        swap = self.get(swap_id)
        if swap.state != state:
            raise RotaError(f"This swap is {swap.state}, not {state}")
        return swap

    def _set(self, swap, **changes):
        changed = replace(swap, **changes)
        self._swaps[swap.id] = changed
        return changed

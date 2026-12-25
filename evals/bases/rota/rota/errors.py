class RotaError(Exception):
    """Something that the user can fix. The command line shows the text."""


class NotFound(RotaError):
    def __init__(self, what, key):
        super().__init__(f"There is no {what} {key}")
        self.what = what
        self.key = key


class NotAllowed(RotaError):
    """A rule says no. `problems` has all the reasons."""

    def __init__(self, problems):
        super().__init__("; ".join(problem.text for problem in problems))
        self.problems = list(problems)

class SqlError(Exception):
    """Something is wrong with a statement. `position` is the index in the text, if we know it."""

    def __init__(self, message, position=None):
        super().__init__(message)
        self.message = message
        self.position = position

    def explain(self, text):
        """The message, the line it is about, and a marker below the place."""
        if self.position is None:
            return self.message
        start = text.rfind("\n", 0, self.position) + 1
        end = text.find("\n", self.position)
        line = text[start:] if end < 0 else text[start:end]
        number = text.count("\n", 0, self.position) + 1
        return f"Line {number}: {self.message}\n{line}\n{' ' * (self.position - start)}^"

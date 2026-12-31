class SolveError(Exception):
    """A mistake in an equation, with a message that says what is wrong."""


class Unsupported(SolveError):
    """Something the Python solver does not do yet (a function it lacks, a form of assignment). The browser solver is
    asked to do the work instead, so the user never gets a wrong answer or a false error."""

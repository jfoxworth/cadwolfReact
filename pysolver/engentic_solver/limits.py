"""A size limit, so one equation such as ones(100000, 100000) cannot fill the memory of the user's computer."""
from __future__ import annotations

from .errors import SolveError

MAX_CELLS = 250_000_000          # 2 GB of real numbers


def check_cells(*sizes: float) -> None:
    """Raise a plain error when a matrix of these sizes (multiplied together) would be too big to build."""
    total = 1.0
    for s in sizes:
        total *= max(float(s), 0.0)
    if total > MAX_CELLS:
        raise SolveError(f"This would make a matrix of {total:,.0f} numbers, which is more than the {MAX_CELLS:,} the Python solver allows.")

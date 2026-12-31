"""The unit and constant tables here are copies of solver/units/*.json, so both solvers read the same data."""
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent.parent
SOURCE = HERE.parent / "solver" / "units"


@pytest.mark.parametrize("name", ["parseUnits.json", "scaleUnits.json", "constants.json"])
def test_copy_is_identical(name):
    assert (HERE / "engentic_solver" / "data" / name).read_bytes() == (SOURCE / name).read_bytes(), (
        f"{name} differs from solver/units/{name}: copy it again (cp solver/units/{name} pysolver/engentic_solver/data/)"
    )

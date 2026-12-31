"""Runs every case of the parity corpus (pysolver/corpus) through this solver and compares with what the browser solver
gives (corpus/expected.json). Values are compared in SI units with a tolerance, units by their base exponents, and
errors by whether there is one. A summary of the differences is printed with `pytest -s`."""
import json
import math
from pathlib import Path

import pytest

from engentic_solver import solve_lines

CORPUS = Path(__file__).resolve().parent.parent / "corpus"
CASES = json.loads((CORPUS / "cases.json").read_text())
EXPECTED = json.loads((CORPUS / "expected.json").read_text())


def _num(v):
    return {"NaN": math.nan, "Infinity": math.inf, "-Infinity": -math.inf}.get(v, v) if isinstance(v, str) else v


def _close(a, b):
    a, b = _num(a), _num(b)
    if isinstance(a, float) and math.isnan(a):
        return isinstance(b, float) and math.isnan(b)
    if isinstance(a, float) and math.isinf(a):
        return a == b
    return abs(a - b) <= 1e-9 * max(1.0, abs(a), abs(b))


def compare(got, want):
    """The first difference between one block's result and the browser's, or None."""
    if bool(got["errors"]) != bool(want["errors"]):
        return f"errors: got {got['errors'][:1]} expected {want['errors'][:1]}"
    if want["errors"]:
        return None
    if got["size"] != want["size"]:
        return f"size {got['size']} vs {want['size']}"
    # The browser solver stores a matrix sparsely: a cell it has no entry for is 0.
    for key in set(got["real"]) | set(want["real"]):
        if not _close(got["real"].get(key, 0.0), want["real"].get(key, 0.0)):
            return f"real[{key}] {got['real'].get(key)} vs {want['real'].get(key)}"
    gi, wi = got["imag"] or {}, want["imag"] or {}
    for key in set(gi) | set(wi):
        if not _close(gi.get(key, 0.0), wi.get(key, 0.0)):
            return f"imag[{key}] {gi.get(key)} vs {wi.get(key)}"
    if any(abs(x - y) > 1e-9 for x, y in zip(got["base"], want["base"])):
        return f"unit {got['base']} vs {want['base']}"
    go, wo = got.get("outputs", []), want.get("outputs", [])
    if len(go) != len(wo):
        return f"{len(go)} other results vs {len(wo)}"
    for k, (g, w) in enumerate(zip(go, wo), start=1):
        if (g["real"] is None) != (w["real"] is None):
            return f"result {k + 1}: one has a value, the other has none"
        if w["real"] is None:
            continue
        if g["size"] != w["size"]:
            return f"result {k + 1}: size {g['size']} vs {w['size']}"
        for key in set(g["real"]) | set(w["real"]):
            if not _close(g["real"].get(key, 0.0), w["real"].get(key, 0.0)):
                return f"result {k + 1}: real[{key}] {g['real'].get(key)} vs {w['real'].get(key)}"
        if any(abs(x - y) > 1e-9 for x, y in zip(g["base"], w["base"])):
            return f"result {k + 1}: unit {g['base']} vs {w['base']}"
    return None


# Cases where the browser solver is wrong (or undefined) and this solver is deliberately different. Each has a reason, and
# the test is "expected to fail": if the two ever agree, the test fails so the entry gets removed.
KNOWN = json.loads((Path(__file__).resolve().parent / "known_differences.json").read_text())


def _param(case):
    mark = [pytest.mark.xfail(strict=True, reason=KNOWN[case["name"]])] if case["name"] in KNOWN else []
    return pytest.param(case, id=case["name"], marks=mark)


@pytest.mark.parametrize("case", [_param(c) for c in CASES])
def test_case(case):
    got = solve_lines(case["lines"])
    handed_over = [g for g in got if g.get("unsupported")]
    if handed_over:
        pytest.skip("handed to the browser solver: " + handed_over[0]["errors"][0])
    want = EXPECTED[case["name"]]
    for g, w, line in zip(got, want, case["lines"]):
        diff = compare(g, w)
        assert diff is None, f"{line!r}: {diff}"

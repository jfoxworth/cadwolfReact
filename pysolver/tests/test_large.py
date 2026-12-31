"""Large results come back as a summary, and big data is fast."""
import time

import numpy as np

from engentic_solver import solve_lines


def test_large_result_is_a_summary_and_small_is_whole():
    r = solve_lines(["v = linspace(0, 1, 100000)", "w = linspace(0, 1, 100)", "s = sum(v)"])
    assert r[0]["real"] is None and r[0]["large"] and r[0]["cells"] == 100000 and r[0]["size"] == "1x100000"
    assert r[0]["summary"]["max"] == 1.0 and r[0]["summary"]["head"][0] == 0.0 and len(r[0]["summary"]["sample"]) <= 501
    assert len(r[1]["real"]) == 100 and "large" not in r[1]
    assert abs(r[2]["real"]["0-0"] - 50000.0) < 1e-6


def test_full_array_on_request():
    r = solve_lines(["v = linspace(0, 1, 20000)"], full=True)
    assert len(r[0]["real"]) == 20000


def test_big_vectors_and_matrices_take_seconds_not_minutes():
    start = time.time()
    r = solve_lines(["v = linspace(0, 1, 5000000)", "w = sqrt(v) * 2 + 1", "s = sum(w)", "A = ones(800, 800)", "B = A * A", "t = trace(B)"])
    assert [x["errors"] for x in r] == [[]] * 6
    assert time.time() - start < 20
    assert r[5]["real"]["0-0"] == 800 * 800

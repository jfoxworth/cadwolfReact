"""Solves a document: its equation blocks, top to bottom. A block sees the blocks above it."""
from __future__ import annotations

import re
from typing import Dict, List, Optional

import numpy as np

from . import units as U
from .errors import SolveError, Unsupported
from .evaluator import Env
from .statement import RESERVED_FUNCTION_NAMES, check_name, run_statement
from .values import Q



def _words(v: float):
    if np.isnan(v):
        return "NaN"
    if np.isinf(v):
        return "Infinity" if v > 0 else "-Infinity"
    return float(v)


# A result with more values than this is reported as a summary, not value by value (the same limit as a block saved
# to the database: utils/blockLimits.ts). The full array stays in the solver and is sent only when asked for.
MAX_FULL_CELLS = 10_000
SAMPLE_POINTS = 500


def summarize(q: Q) -> Dict:
    a = q.a
    flat = a.reshape(-1)
    real = np.real(flat)
    step = max(1, flat.size // SAMPLE_POINTS)
    return {
        "real": None, "imag": None, "size": q.size_text(), "base": [float(x) for x in q.dims],
        "large": True, "cells": int(flat.size),
        "summary": {
            "min": _words(float(np.nanmin(real))) if real.size and not np.all(np.isnan(real)) else "NaN",
            "max": _words(float(np.nanmax(real))) if real.size and not np.all(np.isnan(real)) else "NaN",
            "head": [_words(float(v)) for v in real[:10]],
            "sampleStep": int(step),
            "sample": [_words(float(v)) for v in real[::step]],
            "complex": bool(np.iscomplexobj(a) and np.any(a.imag != 0)),
        },
    }


def to_output(q: Q, full: bool = False) -> Dict:
    """The value as the browser solver reports it: keys 'row-col', real and imaginary parts, size, unit exponents.
    A large result comes back as a summary unless `full` is set."""
    a = q.a
    if a.size > MAX_FULL_CELLS and not full:
        return summarize(q)
    real: Dict[str, object] = {}
    imag: Dict[str, object] = {}
    it = np.ndindex(*a.shape)
    for idx in it:
        key = "-".join(str(i) for i in idx)
        v = a[idx]
        real[key] = _words(float(np.real(v)))
        im = float(np.imag(v)) if np.iscomplexobj(a) else 0.0
        if im != 0:
            imag[key] = _words(im)
    return {"real": real, "imag": imag or None, "size": q.size_text(), "base": [float(x) for x in q.dims]}


def explain_later_definition(msg: str, position: int, defined_at: Dict[str, int]) -> str:
    """Says why a name has no value when another block defines it: below this one, or above it with an error.
    `defined_at` maps a lower-case name to the position (index or block order) of the first block that defines it."""
    m = re.match(r"^Solve3: '([A-Za-z_]\w*)' is not defined\.", msg)
    if not m:
        return msg
    name = m.group(1).lower()
    if name in defined_at and defined_at[name] > position:
        return (f"Solve3: '{m.group(1)}' is defined in a block further down. A block can only use variables from the blocks above it, "
                "so move that block above this one. If the two blocks use each other, that is a circular reference and one of them has to change.")
    if name in defined_at and defined_at[name] < position:
        return f"Solve3: '{m.group(1)}' has no value because the block that defines it, above this one, has an error. Fix that block first."
    return msg


def solve_lines(lines: List[str], full: bool = False) -> List[Dict]:
    """Solves equation lines in order; returns one result per line: variable, real, imag, size, base, errors."""
    env = Env()
    defined_below: Dict[str, int] = {}
    for i, raw in enumerate(lines):
        lhs = raw.split("=")[0].strip()
        names = [n.strip() for n in lhs[1:-1].split(",")] if lhs.startswith("[") and lhs.endswith("]") else [lhs]
        for n in names:
            defined_below.setdefault(n.lower(), i)
    results: List[Dict] = []
    for i, raw in enumerate(lines):
        out: Dict = {"variable": raw.split("=")[0].strip(), "real": None, "imag": None, "size": None, "base": None, "errors": [], "outputs": []}
        try:
            done = run_statement(raw, env)
            out["variable"] = done.name
            out.update(to_output(done.value, full))
            out["errors"] = list(done.errors)
            for nm, v in done.outputs:
                o = {"variable": nm, "real": None, "imag": None, "size": None, "base": None}
                if v is not None:
                    o.update(to_output(v, full))
                out["outputs"].append(o)
        except SolveError as err:
            msg = explain_later_definition(str(err), i, defined_below)
            out["errors"] = [msg]
            if isinstance(err, Unsupported):
                out["unsupported"] = True      # the page asks the browser solver for this one
        results.append(out)
    return results


def solve_document(blocks: List[Dict], **_) -> List[Dict]:
    """Blocks are dicts with 'raw' (the equation text); other block types are not solved yet."""
    return solve_lines([b.get("raw", "") for b in blocks])

"""Evaluates a parsed equation on NumPy arrays with units."""
from __future__ import annotations

import math
from typing import Callable, Dict, List, Optional

import numpy as np

from . import units as U
from .limits import check_cells
from .errors import SolveError
from .parser import (Bin, Call, Index, MatrixLit, Name, Neg, Num, Parser, Range, Slice, UnitLit, tokenize)
from .values import Q, same_dims, scalar
from .units import NDIM


class Env:
    """The variables of a document so far."""

    def __init__(self):
        self.vars: Dict[str, Q] = {}

    def get(self, name: str) -> Optional[Q]:
        if name in self.vars:
            return self.vars[name]
        low = name.lower()
        for k, v in self.vars.items():
            if k.lower() == low:
                return v
        return None

    def set(self, name: str, value: Q):
        for k in list(self.vars):
            if k.lower() == name.lower() and k != name:
                del self.vars[k]
        self.vars[name] = value


ZERO = np.zeros(NDIM)


def evaluate(node, env: Env) -> Q:
    from .functions import call_function   # here to avoid a circle

    if isinstance(node, Num):
        return Q(np.array([[1j * node.value if node.imag else node.value]]))
    if isinstance(node, UnitLit):
        factor, dims = 1.0, np.zeros(NDIM)
        for sym, power in node.terms:
            f, d = U.unit_factor_dims(sym)
            factor *= f ** power
            dims = dims + d * power
        value = node.value * factor
        return Q(np.array([[1j * value if node.imag else value]]), dims)
    if isinstance(node, Name):
        v = env.get(node.name)
        if v is not None:
            return Q(v.a.copy(), v.dims.copy())
        c = U.constant(node.name)
        if c is not None:
            return Q(np.array([[c[0]]]), c[1].copy())
        raise SolveError(f"Solve3: '{node.name}' is not defined. Define it in an earlier block, or check the spelling.")
    if isinstance(node, Neg):
        v = evaluate(node.operand, env)
        return Q(-v.a, v.dims)
    if isinstance(node, Bin):
        return binary(node.op, evaluate(node.left, env), evaluate(node.right, env))
    if isinstance(node, Call):
        return call_function(node, env, evaluate)
    if isinstance(node, MatrixLit):
        return matrix_literal(node, env)
    if isinstance(node, Range):
        return range_value(node, env)
    if isinstance(node, Index):
        return index_value(node, env)
    raise SolveError("Solve3: This part of the equation cannot be solved.")


def _check_add(a: Q, b: Q):
    if a.has_unit != b.has_unit:
        raise SolveError("Solve3: Cannot add/subtract values with different units (mix of dimensioned and dimensionless)")
    if not same_dims(a.dims, b.dims):
        raise SolveError("Solve3: Cannot add/subtract values with incompatible units")


def _match(a: np.ndarray, b: np.ndarray, what: str):
    if a.size == 1 or b.size == 1 or a.shape == b.shape:
        return
    raise SolveError(f"Solve5: Cannot {what} matrices of different sizes ({'x'.join(map(str, a.shape))} and {'x'.join(map(str, b.shape))}).")


def binary(op: str, a: Q, b: Q) -> Q:
    if op in ("+", "-"):
        _check_add(a, b)
        _match(a.a, b.a, "add" if op == "+" else "subtract")
        with np.errstate(all="ignore"):
            r = a.a + b.a if op == "+" else a.a - b.a
        return Q(r, a.dims.copy())
    if op == "*":
        dims = a.dims + b.dims
        if a.a.size == 1 or b.a.size == 1:
            with np.errstate(all="ignore"):
                return Q(a.a * b.a, dims)
        if a.a.ndim > 2 or b.a.ndim > 2:
            raise SolveError("Solve5: Matrix multiplication works on matrices with one or two dimensions.")
        if a.a.shape[1] != b.a.shape[0]:
            raise SolveError(f"Solve5: Cannot multiply a {'x'.join(map(str, a.a.shape))} matrix by a {'x'.join(map(str, b.a.shape))} matrix.")
        with np.errstate(all="ignore"):
            return Q(a.a @ b.a, dims)
    if op == ".*":
        _match(a.a, b.a, "multiply")
        with np.errstate(all="ignore"):
            return Q(a.a * b.a, a.dims + b.dims)
    if op == "/":
        dims = a.dims - b.dims
        if b.a.size == 1:
            if b.a.reshape(-1)[0] == 0:
                raise SolveError("Solve2: Division by zero.")
            with np.errstate(all="ignore"):
                return Q(a.a / b.a.reshape(-1)[0], dims)
        if a.a.size == 1 or a.a.shape == b.a.shape:
            with np.errstate(all="ignore"):
                r = a.a / b.a
            r = np.where(b.a == 0, np.nan, r)
            return Q(r, dims)
        raise SolveError("Solve5: Cannot divide matrices of different sizes.")
    if op == "^":
        return power(a, b)
    raise SolveError(f"Solve3: The operator '{op}' is not supported.")


def power(a: Q, b: Q) -> Q:
    if b.a.size != 1:
        if a.has_unit:
            raise SolveError("Solve5: A unit cannot be raised to a vector of different exponents.")
        if a.a.size == 1 or a.a.shape == b.a.shape:
            with np.errstate(all="ignore"):
                return Q(np.power(a.a.astype(complex) if _needs_complex(a.a, b.a) else a.a, b.a), a.dims.copy())
        raise SolveError("Solve5: Cannot raise matrices of different sizes to each other.")
    e = b.a.reshape(-1)[0]
    if b.has_unit:
        raise SolveError("Solve3: An exponent cannot have a unit.")
    dims = a.dims * float(np.real(e))
    base = a.a
    with np.errstate(all="ignore"):
        if np.iscomplexobj(base) or np.iscomplexobj(e) or (np.any(base < 0) and float(np.real(e)) != int(np.real(e))):
            r = np.power(base.astype(complex), e)
        else:
            r = np.power(base, e)
    return Q(r, dims)


def _needs_complex(base, exp):
    return np.iscomplexobj(base) or np.iscomplexobj(exp) or bool(np.any(np.real(base) < 0) and np.any(np.real(exp) != np.round(np.real(exp))))


# ── matrix pieces ─────────────────────────────────────────────────────────────
def matrix_literal(node: MatrixLit, env: Env) -> Q:
    widths = [len(r) for r in node.rows]
    if any(w != widths[0] for w in widths):
        raise SolveError(f"Matrix1: Every row of a matrix must have the same number of values, but the rows have {', '.join(map(str, widths))}.")
    cells: List[List[Q]] = []
    for row in node.rows:
        out = []
        for cell in row:
            try:
                v = evaluate(cell, env)
            except SolveError as err:
                raise SolveError(f'Matrix2: Cannot solve the value "{_describe(cell)}" in the matrix: {err}')
            if v.a.size != 1:
                # a nested matrix is spliced as a block below
                pass
            out.append(v)
        cells.append(out)
    dims = ZERO.copy()
    for row in cells:
        for v in row:
            if v.has_unit:
                dims = v.dims.copy()
                break
        else:
            continue
        break
    # A matrix holds one unit, so values with different units cannot share one: say so instead of giving one of
    # them the wrong unit.
    for row in cells:
        for v in row:
            if not np.array_equal(v.dims, dims):
                raise SolveError("Matrix3: All the values in a matrix must have the same unit, but these do not. "
                                 "A matrix holds one unit, so put values with different units in separate matrices.")
    blocks = [[c.a for c in row] for row in cells]
    a = np.block(blocks) if any(c.a.size != 1 for row in cells for c in row) else np.array([[c.a.reshape(-1)[0] for c in row] for row in cells])
    return Q(a, dims)


def _describe(node) -> str:
    if isinstance(node, Name):
        return node.name
    if isinstance(node, Num):
        return str(node.value)
    return "expression"


def range_value(node: Range, env: Env) -> Q:
    start = evaluate(node.start, env)
    stop = evaluate(node.stop, env)
    step = evaluate(node.step, env) if node.step is not None else scalar(1.0)
    s, e, st = start.scalar(), stop.scalar(), step.scalar()
    if st == 0:
        raise SolveError("Solve3: The step of a range cannot be 0.")
    n = int(math.floor((e - s) / st + 1e-9)) + 1
    if n < 1:
        raise SolveError("Solve3: The range has no values: its step does not lead from the start to the end.")
    check_cells(n)
    return Q(s + st * np.arange(n, dtype=float), start.dims.copy())


def _index_number(q: Q) -> int:
    v = q.scalar()
    if v != int(v):
        raise SolveError(f"Solve6: An index must be a whole number, but {v:g} was given.")
    return int(v)


def _check(idx: int, count: int) -> int:
    if idx < 0 or idx >= count:
        raise SolveError(f"Solve6: Index {idx} is outside the matrix: it has positions 0 to {count - 1}.")
    return idx


def index_value(node: Index, env: Env) -> Q:
    base = evaluate(node.target, env)
    arr = base.a
    parts = node.parts

    def one(p, count) -> object:
        if isinstance(p, Slice):
            lo = 0 if p.start is None else _check(_index_number(evaluate(p.start, env)), count)
            hi = count - 1 if p.stop is None else _check(_index_number(evaluate(p.stop, env)), count)
            return slice(lo, hi + 1)
        return _check(_index_number(evaluate(p, env)), count)

    if arr.ndim > 2 or len(parts) > 2:
        if len(parts) != arr.ndim:
            raise SolveError(f"Solve6: This matrix is {base.size_text()}, so {arr.ndim} indices are needed, but {len(parts)} were given.")
        sel = tuple(one(p, arr.shape[d]) for d, p in enumerate(parts))
        r = arr[sel]
        return Q(np.asarray(r), base.dims.copy())
    rows, cols = arr.shape
    if len(parts) == 1:
        p = parts[0]
        if rows == 1 or cols == 1:
            n = arr.size
            flat = arr.reshape(-1)
            s = one(p, n)
            if isinstance(s, slice):
                part = flat[s]
                return Q(part.reshape(1, -1) if rows == 1 else part.reshape(-1, 1), base.dims.copy())
            return Q(np.array([[flat[s]]]), base.dims.copy())
        # a 2-D matrix with one index: column j (or rows for a slice)
        s = one(p, cols if not isinstance(p, Slice) else rows)
        if isinstance(s, slice):
            return Q(arr[s, :], base.dims.copy())
        return Q(arr[:, s].reshape(-1, 1), base.dims.copy())
    r = one(parts[0], rows)
    c = one(parts[1], cols)
    sub = arr[r, c]
    if isinstance(r, slice) and not isinstance(c, slice):
        return Q(np.asarray(sub).reshape(-1, 1), base.dims.copy())
    if isinstance(c, slice) and not isinstance(r, slice):
        return Q(np.asarray(sub).reshape(1, -1), base.dims.copy())
    return Q(np.asarray(sub), base.dims.copy())


def evaluate_text(text: str, env: Env) -> Q:
    parser = Parser(tokenize(text), is_variable=lambda n: env.get(n) is not None)
    return evaluate(parser.parse(), env)

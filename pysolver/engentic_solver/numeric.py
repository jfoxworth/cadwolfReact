"""The functions that take an expression and try it at many values: bisect, secant, falsepos, incsearch.

The first argument is not a value but the expression (written with x), so it is read, not evaluated up front. These are
the same iterations as the browser solver (solver/functions/numerical/), step for step, so the answers match; each
trial value of x goes into a copy of the document's variables, with the unit of the bounds.
"""
from __future__ import annotations

import math
from typing import Callable, Dict, List

import numpy as np

from .errors import SolveError, Unsupported
from .units import NDIM
from .values import Q

EXPRESSION_FNS = {"bisect", "secant", "falsepos", "incsearch"}


def _round(v: float) -> int:
    return int(math.floor(v + 0.5))


def _text(node) -> str:
    raw = getattr(node, "raw", None)
    if raw:
        return "".join(t.text for t in raw[0]).strip()
    return "the expression"


def _bounds_dims(name: str, a: Q, b: Q) -> np.ndarray:
    ua, ub = a.has_unit, b.has_unit
    if ua and ub and not np.allclose(a.dims, b.dims):
        raise SolveError(f"{name}: the two bounds must have the same unit.")
    return (a.dims if ua else b.dims).copy() if (ua or ub) else np.zeros(NDIM)


class _NeedComplex(Exception):
    """The expression gave a complex value where a real one was needed."""
    def __init__(self, re: float, im: float):
        self.re, self.im = re, im


def _js(v: float) -> str:
    """A number written the way JavaScript writes it."""
    if v == int(v) and abs(v) < 1e21:
        return str(int(v))
    s = repr(float(v))
    return s.replace("e-0", "e-").replace("e+0", "e+")


def _make_f(name: str, node, env, evaluate, dims: np.ndarray, complex_ok: bool = False) -> Callable[[float], float]:
    from .evaluator import Env
    expr = node.args[0]
    label = _text(node)

    def f(x: float) -> float:
        inner = Env()
        inner.vars = dict(env.vars)
        inner.set("x", Q(np.array([[x]]), dims.copy()))
        try:
            r = evaluate(expr, inner)
        except Unsupported:
            raise
        except SolveError as err:
            raise SolveError(f'"{label}" could not be evaluated at x = {_js(x) if not isinstance(x, complex) else x}: {err}')
        z = complex(r.a.reshape(-1)[0]) if r.a.size else 0.0
        if z.imag != 0:
            if complex_ok:
                return z
            raise _NeedComplex(z.real, z.imag)
        return z.real
    return f


def _scalar(args: List[Q], i: int, default: float) -> float:
    return float(np.real(args[i].a.reshape(-1)[0])) if len(args) > i and args[i].a.size else default


def call_expression_fn(name: str, node, env, evaluate) -> Q:
    n = len(node.args)
    if n < 1:
        raise SolveError(f"{name}() needs the expression as its first argument.")
    rest = [evaluate(a, env) for a in node.args[1:]]
    pad = [Q(np.array([[0.0]])), Q(np.array([[1.0]]))]
    a = rest[0] if len(rest) > 0 else pad[0]
    b = rest[1] if len(rest) > 1 else pad[1]
    dims = _bounds_dims(name, a, b)
    x1, x2 = _scalar([a], 0, 0.0), _scalar([b], 0, 1.0)
    bounds_complex = a.is_complex or b.is_complex
    if bounds_complex and name != "secant":
        raise SolveError(f"{name}() needs a real interval: it looks for a sign change of f(x), and a complex number has no sign. "
                         "Use secant() to find a complex root")
    if name == "secant":
        es = _scalar(rest, 2, 0.0001) if n > 3 else 0.0001
        maxit = _round(_scalar(rest, 3, 50.0)) if n > 4 else 50
        if not bounds_complex:
            try:
                with np.errstate(all="ignore"):
                    return Q(np.array([_secant(_make_f(name, node, env, evaluate, dims), x1, x2, es, maxit)]), dims)
            except _NeedComplex:
                pass
        fc = _make_f(name, node, env, evaluate, dims, complex_ok=True)
        with np.errstate(all="ignore"):
            res = _secant_complex(fc, _cs1(a, 0.0), _cs1(b, 1.0), es, maxit)
        return Q(np.array([[res[0], res[1] + 0j, res[2] + 0j]]), dims)
    f = _make_f(name, node, env, evaluate, dims)
    try:
        return _run_real(name, f, x1, x2, rest, n, dims)
    except _NeedComplex as nc:
        sign = "-" if nc.im < 0 else "+"
        raise SolveError(f'"{_text(node)}" gave a complex value ({_js(nc.re)}{sign}{_js(abs(nc.im))}i), but {name} needs a real one')


def _cs1(q: Q, default: float):
    return complex(q.a.reshape(-1)[0]) if q.a.size else default


def _run_real(name, f, x1, x2, rest, n, dims) -> Q:
    with np.errstate(all="ignore"):
        if name == "incsearch":
            ns = _round(_scalar(rest, 2, 50.0)) if n > 3 else 50
            return Q(_incsearch(f, x1, x2, ns), dims)
        es = _scalar(rest, 2, 0.001) if n > 3 else 0.001
        maxit = _round(_scalar(rest, 3, 50.0)) if n > 4 else 50
        impl = _bisect if name == "bisect" else _falsepos
        return Q(np.array([impl(f, x1, x2, es, maxit)]), dims)


def _bisect(f, xl, xu, es, maxit):
    xr = xu
    ea = 100.0
    it = 0
    while it < maxit:
        xr_old = xr
        xr = (xl + xu) / 2
        fxl, fxr = f(xl), f(xr)
        if xr != 0:
            ea = abs((xr - xr_old) / xr) * 100
        if ea < es or abs(fxr) < 1e-14:
            break
        if fxl * fxr < 0:
            xu = xr
        else:
            xl = xr
        it += 1
    return [xr, ea, it + 1]


def _falsepos(f, xl, xu, es, maxit):
    fl, fu = f(xl), f(xu)
    xr = xu
    ea = 100.0
    it = 0
    while it < maxit:
        xr_old = xr
        sub = xl - xu
        xr = xu - (fu * sub) / (fl - fu) if sub != 0 else 0.0
        fr = f(xr)
        if xr != 0:
            ea = abs((xr - xr_old) / xr) * 100
        if ea < es or abs(fr) < 1e-14:
            break
        if fl * fr < 0:
            xu, fu = xr, fr
        elif fl * fr == 0:
            ea = 0.0
            break
        else:
            xl, fl = xr, fr
        it += 1
    return [xr, ea, it + 1]


def _secant(f, x1, x2, es, maxit):
    y1 = f(x1)
    ea = 100.0
    it = 0
    while it < maxit:
        y2 = f(x2)
        denom = y2 - y1
        if abs(denom) < 1e-14:
            break
        x_new = x2 - y2 * (x2 - x1) / denom
        if x_new != 0:
            ea = abs((x_new - x2) / x_new) * 100
        if ea < es or abs(y2) < 1e-14:
            x2 = x_new
            break
        x1, y1 = x2, y2
        x2 = x_new
        it += 1
    return [x2, ea, it + 1]


def _secant_complex(f, x1, x2, es, maxit):
    """The secant iteration with complex numbers: x(n+1) = x(n) - f(x(n))(x(n) - x(n-1)) / (f(x(n)) - f(x(n-1)))."""
    y1 = f(x1)
    ea = 100.0
    it = 0
    while it < maxit:
        y2 = f(x2)
        denom = y2 - y1
        if abs(denom) < 1e-14:
            break
        x_new = x2 - y2 * (x2 - x1) / denom
        if x_new != 0:
            ea = abs((x_new - x2) / x_new) * 100
        if ea < es or abs(y2) < 1e-14:
            x2 = x_new
            break
        x1, y1 = x2, y2
        x2 = x_new
        it += 1
    return [x2, ea, it + 1]


def _incsearch(f, xmin, xmax, ns) -> np.ndarray:
    xdiff = (xmax - xmin) / ns
    vals = [f(xmin + i * xdiff) for i in range(ns + 1)]
    out = [[xmin + i * xdiff, xmin + (i + 1) * xdiff] for i in range(ns)
           if (vals[i] > 0 and vals[i + 1] < 0) or (vals[i] < 0 and vals[i + 1] > 0)]
    return np.array(out) if out else np.array([[0.0]])


# ── ode4(x, y0, [dy0/dx, dy1/dx, ...]) ────────────────────────────────────────────

def _split_expressions(tokens) -> List[list]:
    """The tokens of the third argument, without one pair of outer brackets, cut at the commas that are not inside brackets."""
    toks = list(tokens)
    if len(toks) >= 2 and toks[0].text in "([" and toks[-1].text in ")]" and toks[0].kind == "op":
        depth, closes_at_end = 0, True
        for i, t in enumerate(toks):
            if t.kind == "op" and t.text in "([":
                depth += 1
            elif t.kind == "op" and t.text in ")]":
                depth -= 1
                if depth == 0 and i != len(toks) - 1:
                    closes_at_end = False
                    break
        if closes_at_end:
            toks = toks[1:-1]
    parts, cur, depth = [], [], 0
    for t in toks:
        if t.kind == "op" and t.text in "([":
            depth += 1
        elif t.kind == "op" and t.text in ")]":
            depth -= 1
        if t.kind == "op" and t.text == "," and depth == 0:
            parts.append(cur)
            cur = []
        else:
            cur.append(t)
    if cur:
        parts.append(cur)
    return parts


def call_ode4(node, env, evaluate) -> Q:
    from .evaluator import Env
    from .parser import Parser
    if len(node.args) < 3 or not node.raw or len(node.raw) < 3:
        raise SolveError("ode4: requires 3 arguments — ode4(x_vector, y0, expr)")
    from .parser import MatrixLit
    xq = evaluate(node.args[0], env)
    # Starting values with different units, [0m, 0m/s]: a matrix holds one unit, so each entry is read on its own and
    # each state keeps its own unit. The result is then plain numbers in SI units.
    state_dims = None
    y0_node = node.args[1]
    if isinstance(y0_node, MatrixLit) and len(y0_node.rows) == 1 and len(y0_node.rows[0]) >= 2:
        cells = [evaluate(c, env) for c in y0_node.rows[0]]
        if all(c.a.size == 1 for c in cells) and any(not np.array_equal(c.dims, cells[0].dims) for c in cells):
            state_dims = [c.dims.copy() for c in cells]
            y0q = Q(np.array([[c.a.reshape(-1)[0] for c in cells]]), np.zeros_like(cells[0].dims))
    if state_dims is None:
        y0q = evaluate(y0_node, env)
    texts = [ts for ts in _split_expressions(node.raw[2])]
    is_var = lambda n: env.get(n) is not None
    trees = [Parser(ts, is_var).parse() for ts in texts]
    labels = ["".join(t.text for t in ts).strip() for ts in texts]
    n_states = len(trees)
    xdims, ydims = xq.dims, y0q.dims

    def dims_of(i: int):
        return (state_dims[i] if state_dims is not None and i < len(state_dims) else ydims).copy()

    def run(cplx: bool) -> Q:
        dt = complex if cplx else float
        times = (xq.a if cplx else np.real(xq.a)).reshape(-1).astype(dt)
        y0 = (y0q.a if cplx else np.real(y0q.a)).reshape(-1)
        y = np.array([y0[i] if i < y0.size else 0.0 for i in range(n_states)], dtype=dt)
        if times.size == 0:
            return Q(y.reshape(-1, 1), ydims.copy())
        inner = Env()
        inner.vars = dict(env.vars)
        for nm in ["x"] + [f"y{i}" for i in range(n_states)]:
            inner.set(nm, Q(np.array([[0.0]]), xdims.copy() if nm == "x" else dims_of(int(nm[1:]))))

        def derivs(x, state) -> np.ndarray:
            inner.vars["x"] = Q(np.array([[x]]), xdims.copy())
            for i in range(n_states):
                inner.vars[f"y{i}"] = Q(np.array([[state[i]]]), dims_of(i))
            out = np.empty(n_states, dtype=dt)
            for i, tree in enumerate(trees):
                try:
                    r = evaluate(tree, inner)
                except Unsupported:
                    raise
                except SolveError as err:
                    at = ", ".join([f"x = {_js(np.real(x))}"] + [f"y{j} = {_js(np.real(state[j]))}" for j in range(n_states)])
                    raise SolveError(f'"{labels[i]}" could not be evaluated at {at}: {err}')
                z = complex(r.a.reshape(-1)[0]) if r.a.size else 0.0
                if z.imag != 0 and not cplx:
                    raise _NeedComplex(z.real, z.imag)
                out[i] = z if cplx else z.real
            return out

        result = np.zeros((n_states, times.size), dtype=dt)
        with np.errstate(all="ignore"):
            for i in range(times.size):
                result[:, i] = y
                if i < times.size - 1:
                    x = times[i]
                    dx = times[i + 1] - x
                    k1 = derivs(x, y)
                    k2 = derivs(x + dx / 2, y + (dx / 2) * k1)
                    k3 = derivs(x + dx / 2, y + (dx / 2) * k2)
                    k4 = derivs(x + dx, y + dx * k3)
                    y = y + (dx / 6) * (k1 + 2 * k2 + 2 * k3 + k4)
        return Q(result, ydims.copy())

    if xq.is_complex or y0q.is_complex:
        return run(True)
    try:
        return run(False)
    except _NeedComplex:
        return run(True)


# ── nsolve(eq1, ..., eqn, x1, guess1, ..., xn, guessn) ────────────────────────────

def _csolve(A: np.ndarray, b: np.ndarray):
    """A·x = b by Gaussian elimination with partial pivoting; None for a singular matrix (same threshold as the browser solver)."""
    n = b.size
    dt = complex if (np.iscomplexobj(A) or np.iscomplexobj(b)) else float
    M = np.hstack([A.astype(dt), b.reshape(-1, 1).astype(dt)])
    for c in range(n):
        p = c + int(np.argmax(np.abs(M[c:, c])))
        if abs(M[p, c]) < 1e-14:
            return None
        if p != c:
            M[[c, p]] = M[[p, c]]
        for r in range(c + 1, n):
            f = M[r, c] / M[c, c]
            M[r, c:] -= f * M[c, c:]
    x = np.zeros(n, dtype=dt)
    for r in range(n - 1, -1, -1):
        x[r] = (M[r, n] - M[r, r + 1:n] @ x[r + 1:n]) / M[r, r]
    return x


def residual_tokens(toks):
    """'a == b' and 'a = b' become 'a - (b)'; an expression with no equals sign is already a residual."""
    from .parser import Tok
    depth = 0
    for i, t in enumerate(toks):
        if t.kind == "op" and t.text in "([":
            depth += 1
        elif t.kind == "op" and t.text in ")]":
            depth -= 1
        elif t.kind == "op" and t.text in ("=", "==") and depth == 0:
            return toks[:i] + [Tok("op", "-", True), Tok("op", "(", True)] + toks[i + 1:] + [Tok("op", ")", False)]
    return toks


def call_nsolve(node, env, evaluate) -> Q:
    from .evaluator import Env
    from .parser import Parser
    argc = len(node.args)
    if argc < 3 or argc % 3 != 0 or not node.raw:
        raise SolveError("nsolve(): give n equations, then each of the n unknowns followed by its starting guess: nsolve(eq1, eq2, x1, guess1, x2, guess2)")
    n = argc // 3
    names, guesses = [], []
    for j in range(n):
        toks = node.raw[n + 2 * j]
        name = "".join(t.text for t in toks).strip()
        if not (len(toks) == 1 and toks[0].kind == "id"):
            raise SolveError(f'nsolve(): "{name}" is not a variable name')
        names.append(name)
        guesses.append(evaluate(node.args[n + 2 * j + 1], env))
    for j, nm in enumerate(names):
        if names.index(nm) != j:
            raise SolveError(f'nsolve(): "{nm}" is listed twice')
    is_var = lambda nm: env.get(nm) is not None
    trees = [Parser(residual_tokens(list(node.raw[i])), is_var).parse() for i in range(n)]
    labels = ["".join(t.text for t in node.raw[i]).strip() for i in range(n)]
    dims = [g.dims.copy() for g in guesses]
    g0 = np.array([complex(g.a.reshape(-1)[0]) if g.a.size else 0.0 for g in guesses], dtype=complex)
    scale = np.array([abs(v) if abs(v) > 0 else 1.0 for v in g0])

    inner = Env()
    inner.vars = dict(env.vars)
    for nm in names:
        inner.set(nm, Q(np.array([[0.0]])))

    def residual(y: np.ndarray) -> np.ndarray:
        vals = y * scale
        for j, nm in enumerate(names):
            inner.set(nm, Q(np.array([[vals[j]]]), dims[j].copy()))
        out = np.empty(n, dtype=complex)
        for i, tree in enumerate(trees):
            try:
                r = evaluate(tree, inner)
            except Unsupported:
                raise
            except SolveError as err:
                at = ", ".join(f"{nm} = {_js(vals[j].real)}" for j, nm in enumerate(names))
                raise SolveError(f'"{labels[i]}" could not be evaluated at {at}: {err}')
            out[i] = complex(r.a.reshape(-1)[0]) if r.a.size else 0.0
        return out

    tol, maxit = 1e-9, 100
    with np.errstate(all="ignore"):
        y = g0 / scale
        F = residual(y)
        row_scale = np.where(np.abs(F) > 0, np.abs(F), 1.0)
        size = lambda f: math.sqrt(float(np.sum((np.abs(f) / row_scale) ** 2)))
        h = 1e-7
        row_max = np.zeros(n)
        for j in range(n):
            yp = y.copy()
            yp[j] += h
            Fp = residual(yp)
            row_max = np.maximum(row_max, np.abs((Fp - F) / h))
        row_scale = np.where(row_max > 0, row_max, row_scale)
        norm = size(F)

        for _ in range(maxit):
            if norm < tol * 1e-3:
                break
            J = np.zeros((n, n), dtype=complex)
            for j in range(n):
                yp = y.copy()
                yp[j] += h
                Fp = residual(yp)
                J[:, j] = (Fp - F) / h / row_scale
            rhs = -F / row_scale
            d = _csolve(J, rhs)
            if d is None:
                raise SolveError("nsolve(): the equations have no unique solution near the starting guesses (the Jacobian is singular). Try different guesses")
            state = {"y": y, "F": F, "norm": norm, "t": 1.0, "taken": d}

            def trial(delta, k) -> bool:
                cand = y + k * delta
                try:
                    Fc = residual(cand)
                    nc = size(Fc)
                    if math.isfinite(nc) and nc < norm:
                        state.update(y=cand, F=Fc, norm=nc, t=k, taken=delta)
                        return True
                except Unsupported:
                    raise
                except SolveError:
                    pass                      # outside the domain of a function
                return False

            accepted = False
            k = 1.0
            while k >= 1 / 8 and not accepted:
                accepted = trial(d, k)
                k /= 2
            if not accepted:
                A = J.conj().T @ J
                g = J.conj().T @ rhs
                lam = 1e-6
                while lam <= 1e8 and not accepted:
                    Al = A.copy()
                    for a in range(n):
                        Al[a, a] = A[a, a] + lam * max(A[a, a].real, 1e-12)
                    dl = _csolve(Al, g)
                    if dl is not None:
                        accepted = trial(dl, 1.0)
                    lam *= 10
            if not accepted:
                if norm < tol:
                    break
                raise SolveError("nsolve(): no step reduces the error, so the iteration is stuck. Try different starting guesses")
            step = max(abs(state["taken"][j]) * state["t"] / max(1.0, abs(y[j])) for j in range(n))
            y, F, norm = state["y"], state["F"], state["norm"]
            if step < tol * 1e-3:
                break
        if not (norm < tol):
            raise SolveError(f"nsolve(): did not converge in {maxit} iterations (the remaining error is {norm:.2e} of its starting size). Try different starting guesses")
    sol = y * scale
    out = Q(np.array([[sol[0]]]), dims[0].copy())
    out.extra = [Q(np.array([[sol[j]]]), dims[j].copy()) for j in range(1, n)]
    return out


# ── derivative(y, h, order, accuracy) and derivativeun(x, y, newx) ───────────────────

def _row(q: Q, name: str) -> np.ndarray:
    a = np.asarray(q.a)
    if a.ndim > 2 or (a.ndim == 2 and min(a.shape) > 1) or (a.ndim == 2 and a.shape[1] == 1 and a.shape[0] > 1):
        raise Unsupported(f"{name}() of a column or a matrix is solved by the browser solver.")
    return a.reshape(-1)


def _opt(args: List[Q], i: int, default: float) -> float:
    return float(np.real(args[i].a.reshape(-1)[0])) if len(args) > i and args[i].a.size else default


def derivative(args: List[Q]) -> Q:
    """Centred finite differences of evenly spaced values. The unit is y's unit divided by h's unit, order times."""
    f = _row(args[0], "derivative")
    h = (complex(np.asarray(args[1].a).reshape(-1)[0]) if args[1].is_complex else _opt(args, 1, 1.0)) if len(args) > 1 else 1.0
    order = _round(_opt(args, 2, 1.0))
    accuracy = _round(_opt(args, 3, 1.0))
    ydims = args[0].dims
    hdims = args[1].dims if len(args) > 1 else np.zeros(NDIM)
    dims = ydims - order * hdims
    n = f.size
    out = None
    with np.errstate(all="ignore"):
        if n >= 5:
            if order == 1 and accuracy == 1:
                out = (f[2:] - f[:-2]) / (2 * h)
            elif order == 1:
                out = (-f[4:] + 8 * f[3:-1] - 8 * f[1:-3] + f[:-4]) / (12 * h)
            elif order == 2 and accuracy == 1:
                out = (f[2:] - 2 * f[1:-1] + f[:-2]) / (h * h)
            elif order == 2:
                out = (-f[4:] + 16 * f[3:-1] - 30 * f[2:-2] + 16 * f[1:-3] - f[:-4]) / (12 * h * h)
            elif order == 3 and accuracy == 1:
                out = (f[4:] - 2 * f[3:-1] + 2 * f[1:-3] - f[:-4]) / (2 * h * h * h)
            elif order == 3 and n >= 7:
                out = (-f[6:] + 8 * f[5:-1] - 13 * f[4:-2] + 13 * f[2:-4] - 8 * f[1:-5] + f[:-6]) / (8 * h * h * h)
            elif order == 4 and accuracy == 1:
                out = (f[4:] - 4 * f[3:-1] + 6 * f[2:-2] - 4 * f[1:-3] + f[:-4]) / (h ** 4)
            elif order == 4 and n >= 7:
                out = (-f[6:] + 12 * f[5:-1] - 39 * f[4:-2] + 56 * f[3:-3] - 39 * f[2:-4] + 12 * f[1:-5] - f[:-6]) / (6 * h ** 4)
    if out is None or out.size == 0:
        return Q(np.array([[0.0]]), dims)
    return Q(out.reshape(1, -1), dims)


def derivativeun(args: List[Q]) -> Q:
    """First derivative at new points from unevenly spaced data: the parabola through the three nearest samples."""
    xs, ys, qs = (_row(a, "derivativeun") for a in args[:3])
    dims = args[1].dims - args[0].dims
    n = xs.size
    if n < 5:
        return Q(np.array([[0.0]]), dims)
    X, Y = xs.tolist(), ys.tolist() + [0.0] * max(0, n - ys.size)
    out = []
    i = 1
    with np.errstate(all="ignore"):
        for qx in qs.tolist():
            found = False
            val = 0.0
            while not found and i < n - 1:
                d0, d1, d2 = abs(qx - X[i - 1]), abs(qx - X[i]), abs(qx - X[i + 1])
                nearest = (d1 < d0 and d1 < d2) or (d1 < d0 and d1 == d2) or (d1 == d0 and d1 < d2) \
                    or (d1 < d2 and i == 1) or (d1 < d0 and i == n - 2)
                if nearest:
                    found = True
                    x0, x1, x2 = X[i - 1], X[i], X[i + 1]
                    f0, f1, f2 = Y[i - 1], Y[i], Y[i + 1]
                    val = (f0 * float(np.float64(2 * qx - x1 - x2) / np.float64((x0 - x1) * (x0 - x2)))
                           + f1 * float(np.float64(2 * qx - x0 - x2) / np.float64((x1 - x0) * (x1 - x2)))
                           + f2 * float(np.float64(2 * qx - x0 - x1) / np.float64((x2 - x0) * (x2 - x1))))
                else:
                    i += 1
            out.append(val if found else 0.0)
    if not out:
        return Q(np.array([[0.0]]), dims)
    return Q(np.array(out).reshape(1, -1), dims)

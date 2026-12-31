"""The built-in functions, on NumPy and SciPy. A function takes the evaluated arguments (each a Q: an array in SI
units and the unit exponents) and returns a Q. Unit rules follow solver/steps/unit-rules.ts."""
from __future__ import annotations

import math
from typing import Callable, Dict, List

import numpy as np
import scipy.linalg as sla
import scipy.special as sps

from .arity import arity_error
from .limits import check_cells
from . import numeric as _numeric
from .complex_funcs import COMPLEX_IMPL
from .numeric import EXPRESSION_FNS, call_expression_fn, call_ode4, call_nsolve
from .errors import SolveError, Unsupported
from .parser import Call
from .units import NDIM
from .values import Q, same_dims, scalar

ZERO = np.zeros(NDIM)
# The functions that work on a matrix of any number of dimensions (solver/steps/07-remove-builtin-equations.ts).
ANY_DIMENSION_FNS = {
    "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh",
    "sec", "csc", "cot", "asec", "acsc", "acot", "asech", "acsch", "acoth", "ln", "log10", "log2",
    "abs", "cbrt", "ceil", "floor", "round", "trunc", "sign", "sqrt", "exp", "expm1", "log1p",
    "deg2rad", "rad2deg", "isnan", "isinf", "factorial", "erf", "erfc", "gamma", "lgamma", "sinc",
    "max", "min", "sum", "mean", "prod", "median", "stdev", "variance", "size", "length", "numel", "num-el", "squash",
}
REGISTRY: Dict[str, Callable[[List[Q]], Q]] = {}


def fn(*names: str):
    def deco(f):
        for n in names:
            REGISTRY[n] = f
        return f
    return deco


def _nan_check(name: str, arg: Q, out: np.ndarray) -> np.ndarray:
    """A real input that gives NaN has no real answer: sqrt(-4), ln(-1), asin(2)."""
    if np.any(np.isnan(out)) and not np.any(np.isnan(arg.a)):
        raise SolveError(f"{name}() has no real answer for this input. The square root or logarithm of a negative number, and asin or acos of a value outside -1 to 1, are examples.")
    return out


def _ofnum(name: str, f):
    """A function of a plain number: uses the SI value of its argument, the result has no unit."""
    def run(args: List[Q]) -> Q:
        a = args[0]
        with np.errstate(all="ignore"):
            out = f(a.a)
        return Q(_nan_check(name, a, out))
    REGISTRY[name] = run


for _n, _f in {
    "sin": np.sin, "cos": np.cos, "tan": np.tan, "asin": np.arcsin, "acos": np.arccos, "atan": np.arctan,
    "sinh": np.sinh, "cosh": np.cosh, "tanh": np.tanh, "asinh": np.arcsinh, "acosh": np.arccosh, "atanh": np.arctanh,
    "exp": np.exp, "ln": np.log, "log2": np.log2, "log10": np.log10, "expm1": np.expm1, "log1p": np.log1p,
    "erf": sps.erf, "erfc": sps.erfc, "gamma": sps.gamma, "lgamma": sps.gammaln, "sinc": lambda x: np.sinc(x / np.pi),
    "sec": lambda x: 1 / np.cos(x), "csc": lambda x: 1 / np.sin(x), "cot": lambda x: 1 / np.tan(x),
    "deg2rad": np.deg2rad, "rad2deg": np.rad2deg,
}.items():
    _ofnum(_n, _f)


@fn("factorial")
def _factorial(args):
    a = args[0].a
    if np.any(a != np.round(a)) or np.any(a < 0):
        raise SolveError("factorial(): the number must be a whole number that is 0 or more.")
    return Q(np.vectorize(lambda v: math.factorial(int(v)) if v <= 170 else math.inf, otypes=[float])(a))


@fn("log")
def _log(args):
    base = args[1].scalar() if len(args) > 1 else 10.0
    with np.errstate(all="ignore"):
        out = np.log(args[0].a) / math.log(base)
    return Q(_nan_check("log", args[0], out))


@fn("abs")
def _abs(args):
    return Q(np.abs(args[0].a), args[0].dims.copy())


@fn("sign")
def _sign(args):
    """sign(x): -1, 0 or 1. sign(x, pos, neg, zero): pos where x > 0, neg where x < 0, zero where x = 0; left out they
    are 1, -1 and 0, so sign(x, 1, 0) is 1 for x > 0 and 0 otherwise. pos, neg and zero are plain numbers."""
    x = args[0].a.real
    if len(args) == 1:
        return Q(np.sign(x))
    pos = args[1].scalar()
    neg = args[2].scalar() if len(args) > 2 else -1.0
    zero = args[3].scalar() if len(args) > 3 else 0.0
    return Q(np.where(np.isnan(x), np.nan, np.where(x > 0, pos, np.where(x < 0, neg, zero))))


def _keep(name, f):
    def run(args):
        return Q(f(args[0].a), args[0].dims.copy())
    REGISTRY[name] = run


_keep("floor", np.floor)
_keep("ceil", np.ceil)
_keep("trunc", np.trunc)
_keep("transpose", lambda a: a.T)
_keep("fliplr", lambda a: a[:, ::-1])
_keep("flipud", lambda a: a[::-1, :])
_keep("conj", np.conj)
_keep("real", np.real)
_keep("imag", np.imag)


@fn("round")
def _round(args):
    n = int(round(args[1].scalar())) if len(args) > 1 else 0
    # JavaScript's Math.round rounds halves up, and so does this
    return Q(np.floor(args[0].a * 10.0 ** n + 0.5) / 10.0 ** n, args[0].dims.copy())


@fn("sqrt")
def _sqrt(args):
    a = args[0]
    with np.errstate(all="ignore"):
        out = np.sqrt(a.a)
    return Q(_nan_check("sqrt", a, out), a.dims / 2)


@fn("cbrt")
def _cbrt(args):
    return Q(np.cbrt(args[0].a), args[0].dims / 3)


@fn("root")
def _root(args):
    n = args[0].scalar()
    v = args[1]
    with np.errstate(all="ignore"):
        out = np.power(v.a, 1.0 / n)
    return Q(_nan_check("root", v, out), v.dims / n)


@fn("power")
def _power(args):
    from .evaluator import power
    return power(args[1], args[0])


def _common(name: str, qs: List[Q]) -> np.ndarray:
    with_unit = [q for q in qs if q.has_unit]
    if not with_unit:
        return ZERO.copy()
    first = with_unit[0].dims
    for q in with_unit[1:]:
        if not same_dims(first, q.dims):
            raise SolveError(f"{name}(): the arguments have different units")
    return first.copy()


@fn("atan2")
def _atan2(args):
    _common("atan2", args)
    return Q(np.arctan2(args[0].a, args[1].a))


@fn("mod")
def _mod(args):
    dims = _common("mod", args)
    with np.errstate(all="ignore"):
        return Q(np.mod(args[0].a, args[1].a), dims)


@fn("hypot")
def _hypot(args):
    dims = _common("hypot", args)
    return Q(np.hypot(args[0].a, args[1].a), dims)


@fn("gcd")
def _gcd(args):
    dims = _common("gcd", args)
    return Q(np.gcd(np.round(args[0].a).astype(np.int64), np.round(args[1].a).astype(np.int64)).astype(float), dims)


@fn("lcm")
def _lcm(args):
    dims = _common("lcm", args)
    return Q(np.lcm(np.round(args[0].a).astype(np.int64), np.round(args[1].a).astype(np.int64)).astype(float), dims)


@fn("nchoosek")
def _nchoosek(args):
    n, k = args[0].scalar(), args[1].scalar()
    return scalar(float(sps.comb(round(n), round(k), exact=True)) if 0 <= k <= n else 0.0)


# ── reductions over every element ───────────────────────────────────────────────
def _gather(args: List[Q]):
    parts = [a.a.reshape(-1) for a in args]
    return np.concatenate(parts)


def _reduce(name, f, dims_rule="same"):
    def run(args):
        dims = _common(name, args)
        data = _gather(args)
        with np.errstate(all="ignore"):
            out = f(data)
        if dims_rule == "square":
            dims = dims * 2
        return Q(np.array([[out]]), dims)
    REGISTRY[name] = run


_reduce("max", lambda d: np.max(d.real) if not np.iscomplexobj(d) else np.max(d))
_reduce("min", lambda d: np.min(d))
_reduce("sum", np.sum)
_reduce("mean", np.mean)
_reduce("median", np.median)
_reduce("range", lambda d: np.max(d) - np.min(d))
_reduce("stdev", lambda d: np.std(d))
_reduce("variance", lambda d: np.var(d), "square")


@fn("mode")
def _mode(args):
    d = _gather(args)
    vals, counts = np.unique(d, return_counts=True)
    return Q(np.array([[vals[np.argmax(counts)]]]), _common("mode", args))


@fn("prod")
def _prod(args):
    d = _gather(args)
    return Q(np.array([[np.prod(d)]]), args[0].dims * d.size)


@fn("cumsum")
def _cumsum(args):
    a = args[0].a
    return Q(np.cumsum(a.reshape(-1)).reshape(a.shape) if min(a.shape) == 1 else np.cumsum(a, axis=0), args[0].dims.copy())


@fn("cumprod")
def _cumprod(args):
    a = args[0].a
    return Q(np.cumprod(a.reshape(-1)).reshape(a.shape) if min(a.shape) == 1 else np.cumprod(a, axis=0), args[0].dims.copy())


@fn("sort")
def _sort(args):
    a = args[0].a
    return Q(np.sort(a.reshape(-1)).reshape(a.shape) if min(a.shape) == 1 else np.sort(a, axis=0), args[0].dims.copy())


@fn("norm")
def _norm(args):
    p = args[1].scalar() if len(args) > 1 else 2.0
    with np.errstate(all="ignore"):
        total = np.sum(np.abs(args[0].a.reshape(-1)) ** p)
        return Q(np.array([[np.float64(total) ** (np.float64(1.0) / np.float64(p))]]), args[0].dims.copy())


@fn("dot")
def _dot(args):
    a, b = args[0], args[1]
    if a.a.size != b.a.size:
        raise SolveError("dot(): the two vectors must have the same number of values.")
    return Q(np.array([[np.sum(a.a.reshape(-1) * b.a.reshape(-1))]]), a.dims + b.dims)


@fn("cross")
def _cross(args):
    a, b = args[0], args[1]
    if a.a.size != 3 or b.a.size != 3:
        raise SolveError("cross(): both vectors must have 3 values.")
    return Q(np.cross(a.a.reshape(-1), b.a.reshape(-1)).reshape(a.a.shape), a.dims + b.dims)


def _square(name: str, q: Q) -> np.ndarray:
    a = q.a
    if a.ndim != 2 or a.shape[0] != a.shape[1]:
        raise SolveError(f"{name}(): the matrix must be square, but this one has {a.shape[0]} row{'' if a.shape[0] == 1 else 's'} and {a.shape[1]} column{'' if a.shape[1] == 1 else 's'}.")
    return a


@fn("det")
def _det(args):
    a = _square("det", args[0])
    return Q(np.array([[np.linalg.det(a)]]), args[0].dims * a.shape[0])


@fn("trace")
def _trace(args):
    a = _square("trace", args[0])
    return Q(np.array([[np.trace(a)]]), args[0].dims.copy())


@fn("inverselu")
def _inverse(args):
    a = _square("inverselu", args[0])
    try:
        return Q(np.linalg.inv(a), -args[0].dims)
    except np.linalg.LinAlgError:
        raise SolveError("inverselu(): the matrix is singular, so it has no inverse.")


@fn("solve")
def _solve(args):
    a = _square("solve", args[0])
    try:
        return Q(np.linalg.solve(a, args[1].a), args[1].dims - args[0].dims)
    except np.linalg.LinAlgError:
        raise SolveError("solve(): the matrix is singular, so the system has no single solution.")


@fn("matpow")
def _matpow(args):
    a = _square("matpow", args[0])
    n = int(round(args[1].scalar()))
    return Q(np.linalg.matrix_power(a, n), args[0].dims * n)


@fn("diag")
def _diag(args):
    a = args[0].a
    if min(a.shape) == 1:
        return Q(np.diag(a.reshape(-1)), args[0].dims.copy())
    return Q(np.diag(a).reshape(-1, 1), args[0].dims.copy())


@fn("size")
def _size(args):
    a = args[0].a
    if len(args) > 1:
        d = int(round(args[1].scalar()))
        return scalar(float(a.shape[d - 1]) if 1 <= d <= a.ndim else 1.0)
    return scalar(float(a.shape[0]))


@fn("numel")
def _numel(args):
    return scalar(float(args[0].a.size))


@fn("length")
def _length(args):
    return scalar(float(max(args[0].a.shape)))


@fn("linspace")
def _linspace(args):
    dims = _common("linspace", args[:2])
    n = int(round(args[2].scalar())) if len(args) > 2 else 100
    check_cells(n)
    return Q(np.linspace(args[0].scalar(), args[1].scalar(), n).reshape(1, -1), dims)


def _filled(name, value):
    def run(args):
        for a in args:
            if a.scalar() < 0:
                raise SolveError(f"{name}(): a size cannot be negative.")
        m = max(1, int(round(args[0].scalar()))) if args else 1
        n = max(1, int(round(args[1].scalar()))) if len(args) > 1 else m
        check_cells(m, n)
        return Q(np.full((m, n), value))
    REGISTRY[name] = run


_filled("ones", 1.0)
_filled("zeros", 0.0)


@fn("identity")
def _identity(args):
    check_cells(args[0].scalar(), args[0].scalar())
    return Q(np.eye(max(1, int(round(args[0].scalar())))))


@fn("fourier")
def _fourier(args):
    """The whole complex discrete Fourier transform of a vector, as a row."""
    a = args[0].a
    if a.ndim > 2 or (min(a.shape) > 1):
        raise Unsupported("fourier() of a matrix is not done by the Python solver.")
    flat = a.reshape(-1)
    if flat.size == 0:
        raise Unsupported("fourier() of nothing is not done by the Python solver.")
    return Q(np.fft.fft(flat).reshape(1, -1), args[0].dims.copy())


@fn("fft")
def _fft(args):
    """Magnitude spectrum, scaled by 2/N, for the first N/2 frequencies; the data is padded with zeros to a power of 2."""
    data = args[0].a.reshape(-1).astype(float)
    size = 1 << max(0, math.ceil(math.log2(max(len(data), 1))))
    padded = np.zeros(size)
    padded[:len(data)] = data
    spectrum = (2.0 / size) * np.abs(np.fft.fft(padded))[: size // 2]
    return Q(spectrum.reshape(1, -1), args[0].dims.copy())


@fn("polyfit")
def _polyfit(args):
    """polyfit(order, x, y): the coefficients, lowest power first, as a column."""
    order = int(round(args[0].scalar()))
    x, y = args[1].a.reshape(-1), args[2].a.reshape(-1)
    if len(x) != len(y):
        raise SolveError("polyfit(): x and y must have the same number of values.")
    coef = np.polyfit(x, y, order)[::-1]
    return Q(coef.reshape(-1, 1), args[2].dims.copy())


@fn("interpolate")
def _interpolate(args):
    """interpolate(vec, n): n values in each gap between neighbours (straight lines), the original points kept."""
    v = args[0].a.reshape(-1)
    n = int(round(args[1].scalar())) if len(args) > 1 else 1
    if len(v) < 2 or n < 1:
        return Q(v.reshape(1, -1), args[0].dims.copy())
    xs = np.linspace(0, len(v) - 1, (len(v) - 1) * n + 1)
    return Q(np.interp(xs, np.arange(len(v)), v).reshape(1, -1), args[0].dims.copy())


@fn("integrate")
def _integrate(args):
    """Trapezoid rule over (x, y) data; the unit is y times x."""
    x, y = args[0].a.reshape(-1), args[1].a.reshape(-1)
    if len(x) != len(y) or len(x) < 2:
        raise SolveError("Integrate(): x and y need the same number of values, at least 2.")
    return Q(np.array([[np.trapz(y, x) if hasattr(np, "trapz") else np.trapezoid(y, x)]]), args[0].dims + args[1].dims)


@fn("ifelse")
def _ifelse(args):
    raise SolveError("IfElse: internal")   # handled in call_function


# Functions that need an order between values: complex numbers have none.
ORDERED_FNS = {"min", "max", "minu", "maxu", "minind", "maxind", "median", "range", "sort", "percentile", "quantile", "cummax",
               "cummin", "unique", "clip", "argsort", "searchsorted", "firstpos", "first-pos", "histogram", "threshold"}


def call_function(node: Call, env, evaluate) -> Q:
    name = node.name.lower()
    written = 0 if (len(node.args) == 0) else len(node.args)
    if name != "ifelse":
        bad = arity_error(name, written)
        if bad:
            raise SolveError(f"Solve5: Error in {name}(): {bad}")
    if name == "ifelse":
        return _call_ifelse(node, env, evaluate)
    if name == "nsolve":
        return call_nsolve(node, env, evaluate)
    if name == "ode4":
        return call_ode4(node, env, evaluate)
    if name in EXPRESSION_FNS:
        return call_expression_fn(name, node, env, evaluate)
    f = REGISTRY.get(name)
    if name in COMPLEX_IMPL:
        real_f = f
        f = lambda a, real_f=real_f, name=name: COMPLEX_IMPL[name](a) if any(q.is_complex for q in a) else real_f(a)
    if f is None:
        raise Unsupported(f"Solve3: '{node.name}' is not a function that the Python solver knows yet.")
    args = [evaluate(a, env) for a in node.args]
    if name in ORDERED_FNS and any(a.is_complex for a in args):
        raise SolveError(f"Solve5: Error in {name}(): complex numbers cannot be ordered; use {name}(abs(z)) to compare magnitudes")
    many = next((a for a in args if a.a.ndim > 2), None)
    if many is not None and name not in ANY_DIMENSION_FNS:
        raise SolveError(f"{name}() works on matrices with one or two dimensions, but was given a matrix that is {many.size_text()}. "
                         "Take out one part of it first, for example M[:][:][0].")
    try:
        out = f(args)
        # A function that gives NaN from numbers that are not NaN has no real answer (the browser solver says so for every function).
        if np.any(np.isnan(out.a)) and not any(np.any(np.isnan(a.a)) for a in args):
            raise SolveError(f"{name}() has no real answer for this input. The square root or logarithm of a negative number, and asin or acos of a value outside -1 to 1, are examples.")
        return out
    except Unsupported:
        raise
    except SolveError as err:
        raise SolveError(f"Solve5: Error in {name}(): {err}")


def _call_ifelse(node: Call, env, evaluate) -> Q:
    n = len(node.args)
    if n < 4 or n > 5:
        raise SolveError(f"IfElse: requires 4 or 5 arguments, got {n}")
    op = "".join(t.text for t in node.raw[1]).strip()
    left = evaluate(node.args[0], env)
    right = evaluate(node.args[2], env)
    a, b = left.scalar(), right.scalar()
    tests = {"==": a == b, "!=": a != b, "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b}
    if op not in tests:
        raise SolveError(f"IfElse: the comparison '{op}' is not one of ==, !=, <, <=, >, >=.")
    if tests[op]:
        return evaluate(node.args[3], env)
    return evaluate(node.args[4], env) if n == 5 else scalar(0.0)


REGISTRY["derivative"] = _numeric.derivative
REGISTRY["derivativeun"] = _numeric.derivativeun


from . import functions_more  # noqa: E402,F401  (registers the rest of the functions)
